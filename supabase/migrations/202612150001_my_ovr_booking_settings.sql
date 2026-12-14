-- My OVR booking requests and preference extensions. Additive only.
begin;

alter table public.customer_preferences
  add column if not exists profile_settings jsonb not null default '{}'::jsonb check (jsonb_typeof(profile_settings)='object');

alter table public.customer_vehicles
  add column if not exists year smallint,
  add column if not exists transmission text check (transmission is null or transmission in ('manual','automatic'));

alter table public.customer_favorite_addresses
  add column if not exists longitude double precision,
  add column if not exists latitude double precision,
  add constraint customer_favorite_addresses_coordinates_pair check ((longitude is null) = (latitude is null));

create table if not exists public.customer_bookings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  vehicle_id uuid references public.customer_vehicles(id) on delete set null,
  service_type text not null check (service_type in ('personal_return','vehicle_only')),
  status text not null default 'requested' check (status in ('requested','needs_manual_quote','accepted','declined','cancelled','completed')),
  origin_label text not null check (length(trim(origin_label)) between 4 and 300),
  destination_label text not null check (length(trim(destination_label)) between 4 and 300),
  origin_point jsonb not null check (jsonb_typeof(origin_point)='object'),
  destination_point jsonb not null check (jsonb_typeof(destination_point)='object'),
  route_geometry jsonb not null check (jsonb_typeof(route_geometry)='object'),
  distance_meters integer not null check (distance_meters between 1 and 300000),
  duration_seconds integer not null check (duration_seconds between 1 and 2999),
  estimated_price_cents integer check (estimated_price_cents is null or estimated_price_cents >= 0),
  pickup_at timestamptz not null,
  allow_foldable_transport boolean not null default false,
  vehicle_snapshot jsonb not null default '{}'::jsonb check (jsonb_typeof(vehicle_snapshot)='object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists customer_bookings_user_pickup_idx on public.customer_bookings(user_id,pickup_at desc);
alter table public.customer_bookings enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='customer_bookings' and policyname='customer_bookings_select_self') then
    create policy customer_bookings_select_self on public.customer_bookings for select to authenticated using (user_id=(select auth.uid()));
  end if;
end $$;
revoke all on public.customer_bookings from anon,authenticated;
grant select on public.customer_bookings to authenticated;

create or replace function public.create_my_ovr_booking(
  p_service_type text,
  p_origin_label text,
  p_destination_label text,
  p_origin_point jsonb,
  p_destination_point jsonb,
  p_route_geometry jsonb,
  p_distance_meters integer,
  p_duration_seconds integer,
  p_pickup_at timestamptz,
  p_vehicle_id uuid default null,
  p_allow_foldable_transport boolean default false
)
returns public.customer_bookings
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  price integer;
  new_status text := 'requested';
  vehicle_data jsonb := '{}'::jsonb;
  result public.customer_bookings;
begin
  if uid is null or auth.role() <> 'authenticated' then raise exception 'Authentication required.' using errcode='42501'; end if;
  if not exists (select 1 from public.user_roles where user_id=uid and role='customer') then raise exception 'My OVR customer account required.' using errcode='42501'; end if;
  if p_service_type not in ('personal_return','vehicle_only') then raise exception 'Service type is invalid.' using errcode='22023'; end if;
  if length(trim(coalesce(p_origin_label,''))) < 4 or length(trim(coalesce(p_origin_label,''))) > 300
    or length(trim(coalesce(p_destination_label,''))) < 4 or length(trim(coalesce(p_destination_label,''))) > 300 then raise exception 'Address is invalid.' using errcode='22023'; end if;
  if jsonb_typeof(p_origin_point) <> 'object' or jsonb_typeof(p_destination_point) <> 'object'
    or jsonb_typeof(p_route_geometry) <> 'object' or octet_length(p_route_geometry::text) > 1000000 then raise exception 'Route geometry is invalid.' using errcode='22023'; end if;
  if p_distance_meters not between 1 and 300000 or p_duration_seconds not between 1 and 2999 then raise exception 'The route is outside the OVR service area.' using errcode='22023'; end if;
  if p_pickup_at < now() + interval '2 hours' then raise exception 'Pickup must be booked at least 2 hours ahead.' using errcode='22023'; end if;
  if p_vehicle_id is not null then
    select jsonb_build_object('label',label,'make',make,'model',model,'year',year,'color',color,'transmission',transmission)
      into vehicle_data from public.customer_vehicles where id=p_vehicle_id and user_id=uid;
    if not found then raise exception 'The selected vehicle does not belong to this account.' using errcode='42501'; end if;
  end if;
  if p_service_type='vehicle_only' then
    price := null; new_status := 'needs_manual_quote';
  elsif p_duration_seconds < 900 then price := 1490;
  elsif p_duration_seconds <= 1200 then price := 2490;
  elsif p_duration_seconds <= 1740 then price := 3990;
  else price := 6900;
  end if;
  insert into public.customer_bookings(user_id,vehicle_id,service_type,status,origin_label,destination_label,origin_point,destination_point,route_geometry,distance_meters,duration_seconds,estimated_price_cents,pickup_at,allow_foldable_transport,vehicle_snapshot)
    values(uid,p_vehicle_id,p_service_type,new_status,trim(p_origin_label),trim(p_destination_label),p_origin_point,p_destination_point,p_route_geometry,p_distance_meters,p_duration_seconds,price,p_pickup_at,coalesce(p_allow_foldable_transport,false),vehicle_data)
    returning * into result;
  return result;
end;
$$;
revoke all on function public.create_my_ovr_booking(text,text,text,jsonb,jsonb,jsonb,integer,integer,timestamptz,uuid,boolean) from public,anon;
grant execute on function public.create_my_ovr_booking(text,text,text,jsonb,jsonb,jsonb,integer,integer,timestamptz,uuid,boolean) to authenticated;

-- Customer deletion also erases personal reservation requests and snapshots.
create or replace function public.delete_ovr_customer_account(target_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server authorization required.' using errcode='42501'; end if;
  if not exists (select 1 from public.user_roles where user_id=target_user_id and role='customer') then raise exception 'My OVR customer account not found.' using errcode='P0002'; end if;
  if exists (select 1 from public.businesses where owner_id=target_user_id)
     or exists (select 1 from public.event_requests where created_by=target_user_id)
     or exists (select 1 from public.admin_request_notes where admin_id=target_user_id)
     or exists (select 1 from public.admin_permissions where granted_by=target_user_id) then
    raise exception 'This account has linked professional or administrative records; contact OVR for a reviewed deletion.' using errcode='23503';
  end if;
  delete from public.customer_bookings where user_id=target_user_id;
  delete from public.customer_favorite_addresses where user_id=target_user_id;
  delete from public.customer_vehicles where user_id=target_user_id;
  delete from public.customer_preferences where user_id=target_user_id;
  delete from public.web_push_subscriptions where user_id=target_user_id;
  delete from public.account_consents where user_id=target_user_id;
  delete from public.admin_notifications where user_id=target_user_id;
  delete from public.user_roles where user_id=target_user_id;
  delete from public.profiles where id=target_user_id;
  delete from auth.users where id=target_user_id;
  if not found then raise exception 'Authentication account was not deleted.' using errcode='P0002'; end if;
end $$;
revoke all on function public.delete_ovr_customer_account(uuid) from public,anon,authenticated;
grant execute on function public.delete_ovr_customer_account(uuid) to service_role;

commit;
