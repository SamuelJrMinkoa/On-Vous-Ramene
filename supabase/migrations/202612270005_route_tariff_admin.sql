-- Shared, versioned-at-audit pricing bands for the public route estimate and My OVR.
create table if not exists public.ovr_route_tariff_bands (
  band_key text primary key check (band_key in ('lt15','15to20','20to29','gt29')),
  label text not null,
  min_seconds integer not null check (min_seconds >= 0),
  max_seconds integer check (max_seconds is null or max_seconds >= min_seconds),
  amount_cents integer not null check (amount_cents between 0 and 10000000),
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
insert into public.ovr_route_tariff_bands(band_key,label,min_seconds,max_seconds,amount_cents) values
  ('lt15','Moins de 15 minutes',0,899,1490),
  ('15to20','De 15 à 20 minutes',900,1200,2490),
  ('20to29','Plus de 20 à 29 minutes',1201,1740,3990),
  ('gt29','Plus de 29 minutes',1741,null,6900)
on conflict (band_key) do nothing;
alter table public.ovr_route_tariff_bands enable row level security;
revoke all on public.ovr_route_tariff_bands from public, authenticated;
grant select on public.ovr_route_tariff_bands to anon, authenticated;
drop policy if exists ovr_route_tariffs_public_read on public.ovr_route_tariff_bands;
create policy ovr_route_tariffs_public_read on public.ovr_route_tariff_bands for select to anon,authenticated using (active);

create table if not exists public.ovr_route_tariff_audit (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references auth.users(id),
  reason text not null,
  before_rates jsonb not null,
  after_rates jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.ovr_route_tariff_audit enable row level security;
revoke all on public.ovr_route_tariff_audit from public,anon,authenticated;
grant select on public.ovr_route_tariff_audit to authenticated;
drop policy if exists ovr_route_tariff_audit_admin_read on public.ovr_route_tariff_audit;
create policy ovr_route_tariff_audit_admin_read on public.ovr_route_tariff_audit for select to authenticated using (public.is_ovr_admin());

create or replace function public.admin_update_ovr_route_tariffs(requested_rates jsonb, change_reason text)
returns void language plpgsql security definer set search_path=''
as $$
declare actor uuid := (select auth.uid()); before_values jsonb; after_values jsonb; item record;
begin
  if actor is null or not public.is_ovr_admin() then raise exception 'Administrator access required.' using errcode='42501'; end if;
  if length(trim(coalesce(change_reason,''))) < 3 or jsonb_typeof(requested_rates) <> 'object' then raise exception 'A reason and tariff rates are required.' using errcode='22023'; end if;
  if (select count(*) from jsonb_object_keys(requested_rates)) <> 4
    or not (requested_rates ?& array['lt15','15to20','20to29','gt29']) then raise exception 'All four pricing bands are required.' using errcode='22023'; end if;
  if exists(select 1 from jsonb_each_text(requested_rates) e where e.value !~ '^[0-9]{1,8}$' or e.value::bigint > 10000000) then raise exception 'A price is invalid.' using errcode='22023'; end if;
  select jsonb_object_agg(band_key,amount_cents) into before_values from public.ovr_route_tariff_bands where active;
  for item in select key,value from jsonb_each_text(requested_rates) loop
    update public.ovr_route_tariff_bands set amount_cents=item.value::integer,updated_at=now(),updated_by=actor where band_key=item.key and active;
    if not found then raise exception 'A pricing band is missing.' using errcode='P0002'; end if;
  end loop;
  select jsonb_object_agg(band_key,amount_cents) into after_values from public.ovr_route_tariff_bands where active;
  insert into public.ovr_route_tariff_audit(admin_id,reason,before_rates,after_rates) values(actor,left(trim(change_reason),1000),coalesce(before_values,'{}'::jsonb),coalesce(after_values,'{}'::jsonb));
end;
$$;
revoke all on function public.admin_update_ovr_route_tariffs(jsonb,text) from public,anon;
grant execute on function public.admin_update_ovr_route_tariffs(jsonb,text) to authenticated;

create or replace function public.ovr_route_price_for_duration(requested_duration_seconds integer)
returns integer language sql stable security definer set search_path=''
as $$ select amount_cents from public.ovr_route_tariff_bands where active and requested_duration_seconds between min_seconds and coalesce(max_seconds,2147483647) limit 1 $$;
revoke all on function public.ovr_route_price_for_duration(integer) from public,anon,authenticated;
grant execute on function public.ovr_route_price_for_duration(integer) to authenticated;

create or replace function public.quote_my_ovr_booking(p_service_type text,p_duration_seconds integer)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare price integer;
begin
  if auth.uid() is null or auth.role()<>'authenticated' or not exists(select 1 from public.user_roles where user_id=auth.uid() and role='customer') then raise exception 'My OVR customer account required.' using errcode='42501'; end if;
  if p_service_type not in ('personal_return','vehicle_only') then raise exception 'Service type is invalid.' using errcode='22023'; end if;
  if p_duration_seconds is null or p_duration_seconds < 1 or p_duration_seconds >= 3000 then return jsonb_build_object('eligible',false,'duration_seconds',p_duration_seconds,'estimated_price_cents',null); end if;
  if p_service_type='vehicle_only' then price:=null; else price:=public.ovr_route_price_for_duration(p_duration_seconds); end if;
  if p_service_type='personal_return' and price is null then raise exception 'Route pricing is not configured.' using errcode='55000'; end if;
  return jsonb_build_object('eligible',true,'duration_seconds',p_duration_seconds,'estimated_price_cents',price);
end;
$$;
revoke all on function public.quote_my_ovr_booking(text,integer) from public,anon;
grant execute on function public.quote_my_ovr_booking(text,integer) to authenticated;

create or replace function public.create_my_ovr_booking(
  p_service_type text,p_origin_label text,p_destination_label text,p_origin_point jsonb,p_destination_point jsonb,p_route_geometry jsonb,
  p_distance_meters integer,p_duration_seconds integer,p_pickup_at timestamptz,p_vehicle_id uuid default null,
  p_allow_foldable_transport boolean default false,p_additional_info text default ''
)
returns public.customer_bookings language plpgsql security definer set search_path='' as $$
declare
  uid uuid:=auth.uid(); price integer; vehicle_data jsonb:='{}'::jsonb; profile_data public.profiles;
  preference_data jsonb:='{}'::jsonb; result public.customer_bookings; history_id uuid;
begin
  if uid is null or auth.role()<>'authenticated' then raise exception 'Authentication required.' using errcode='42501'; end if;
  if not exists(select 1 from public.user_roles where user_id=uid and role='customer') then raise exception 'My OVR customer account required.' using errcode='42501'; end if;
  if p_service_type not in ('personal_return','vehicle_only') then raise exception 'Service type is invalid.' using errcode='22023'; end if;
  if length(trim(coalesce(p_origin_label,''))) not between 4 and 300 or length(trim(coalesce(p_destination_label,''))) not between 4 and 300 then raise exception 'Address is invalid.' using errcode='22023'; end if;
  if jsonb_typeof(p_origin_point)<>'object' or jsonb_typeof(p_destination_point)<>'object' or jsonb_typeof(p_route_geometry)<>'object' or octet_length(p_route_geometry::text)>1000000 then raise exception 'Route geometry is invalid.' using errcode='22023'; end if;
  if p_distance_meters not between 1 and 300000 or p_duration_seconds not between 1 and 2999 then raise exception 'The route is outside the OVR service area.' using errcode='22023'; end if;
  if p_pickup_at<now()+interval '2 hours' then raise exception 'Pickup must be booked at least 2 hours ahead.' using errcode='22023'; end if;
  select * into profile_data from public.profiles where id=uid;
  if not found then raise exception 'Customer profile is not available.' using errcode='P0002'; end if;
  select coalesce(onboarding_answers,'{}'::jsonb) into preference_data from public.customer_preferences where user_id=uid;
  if p_vehicle_id is not null then
    select jsonb_build_object('label',label,'make',make,'model',model,'year',year,'color',color,'transmission',transmission) into vehicle_data from public.customer_vehicles where id=p_vehicle_id and user_id=uid;
    if not found then raise exception 'The selected vehicle does not belong to this account.' using errcode='42501'; end if;
  end if;
  if p_service_type='vehicle_only' then price:=null; else price:=public.ovr_route_price_for_duration(p_duration_seconds); end if;
  if p_service_type='personal_return' and price is null then raise exception 'Route pricing is not configured.' using errcode='55000'; end if;
  insert into public.customer_bookings(user_id,vehicle_id,service_type,status,origin_label,destination_label,origin_point,destination_point,route_geometry,distance_meters,duration_seconds,estimated_price_cents,pickup_at,allow_foldable_transport,vehicle_snapshot,customer_first_name,customer_last_name,customer_email,customer_phone,preferred_valet,additional_info)
  values(uid,p_vehicle_id,p_service_type,'pending_validation',trim(p_origin_label),trim(p_destination_label),p_origin_point,p_destination_point,p_route_geometry,p_distance_meters,p_duration_seconds,price,p_pickup_at,coalesce(p_allow_foldable_transport,false),vehicle_data,profile_data.first_name,profile_data.last_name,profile_data.email,profile_data.phone,coalesce(preference_data->>'valet_gender','no_preference'),left(trim(coalesce(p_additional_info,'')),2000)) returning * into result;
  insert into public.customer_booking_status_history(booking_id,actor_user_id,status) values(result.id,uid,result.status) returning id into history_id;
  insert into public.customer_booking_email_outbox(booking_id,event_id,event_type) values(result.id,history_id,'booking_created');
  insert into public.admin_notifications(notification_type,user_id,account_type,payload) values('customer_booking',uid,'customer',jsonb_build_object('booking_id',result.id,'reservation_number',result.reservation_number,'pickup_at',result.pickup_at,'origin',result.origin_label,'destination',result.destination_label));
  return result;
end;
$$;
revoke all on function public.create_my_ovr_booking(text,text,text,jsonb,jsonb,jsonb,integer,integer,timestamptz,uuid,boolean,text) from public,anon,authenticated;
grant execute on function public.create_my_ovr_booking(text,text,text,jsonb,jsonb,jsonb,integer,integer,timestamptz,uuid,boolean,text) to authenticated;
notify pgrst,'reload schema';
