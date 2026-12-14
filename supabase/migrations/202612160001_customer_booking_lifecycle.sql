-- OVR customer booking lifecycle. Additive and data-preserving.
begin;

create sequence if not exists public.customer_booking_number_seq;

alter table public.customer_bookings
  add column if not exists reservation_number text,
  add column if not exists customer_first_name text not null default '',
  add column if not exists customer_last_name text not null default '',
  add column if not exists customer_email text not null default '',
  add column if not exists customer_phone text not null default '',
  add column if not exists preferred_valet text not null default 'no_preference',
  add column if not exists additional_info text not null default '',
  add column if not exists decline_reason text not null default '';

update public.customer_bookings
set reservation_number = 'OVR-' || to_char(created_at at time zone 'UTC', 'YYYYMMDD') || '-' || upper(substr(replace(id::text, '-', ''), 1, 8))
where reservation_number is null;

alter table public.customer_bookings alter column reservation_number set default
  ('OVR-' || to_char(now() at time zone 'UTC', 'YYYYMMDD') || '-' || lpad(nextval('public.customer_booking_number_seq')::text, 6, '0'));
alter table public.customer_bookings alter column reservation_number set not null;
create unique index if not exists customer_bookings_reservation_number_uidx on public.customer_bookings(reservation_number);

alter table public.customer_bookings drop constraint if exists customer_bookings_status_check;
update public.customer_bookings set status = case status
  when 'requested' then 'pending_validation'
  when 'needs_manual_quote' then 'pending_validation'
  when 'declined' then 'refused'
  else status end;
alter table public.customer_bookings alter column status set default 'pending_validation';
alter table public.customer_bookings add constraint customer_bookings_status_check
  check (status in ('pending_validation','under_review','accepted','refused','cancelled','in_progress','completed'));

create table if not exists public.customer_booking_status_history (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.customer_bookings(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  status text not null check (status in ('pending_validation','under_review','accepted','refused','cancelled','in_progress','completed')),
  reason text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists customer_booking_history_booking_idx on public.customer_booking_status_history(booking_id, created_at);
insert into public.customer_booking_status_history(booking_id,actor_user_id,status,created_at)
select b.id,null,b.status,b.created_at from public.customer_bookings b
where not exists (select 1 from public.customer_booking_status_history h where h.booking_id=b.id);
alter table public.customer_booking_status_history enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='customer_booking_status_history' and policyname='customer_booking_history_read_owner_admin') then
    create policy customer_booking_history_read_owner_admin on public.customer_booking_status_history
      for select to authenticated using (
        exists (select 1 from public.customer_bookings b where b.id=booking_id and b.user_id=(select auth.uid()))
        or (select public.is_ovr_admin())
      );
  end if;
end $$;
revoke all on public.customer_booking_status_history from anon, authenticated;
grant select on public.customer_booking_status_history to authenticated;

create table if not exists public.customer_booking_email_outbox (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.customer_bookings(id) on delete cascade,
  event_id uuid not null references public.customer_booking_status_history(id) on delete cascade,
  event_type text not null check (event_type in ('booking_created','status_changed')),
  delivery_status text not null default 'pending' check (delivery_status in ('pending','sent','failed')),
  resend_email_id text,
  attempt_count integer not null default 0,
  last_error text not null default '',
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (booking_id,event_id)
);
alter table public.customer_booking_email_outbox enable row level security;
revoke all on public.customer_booking_email_outbox from anon, authenticated;
grant select, update on public.customer_booking_email_outbox to service_role;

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
  p_allow_foldable_transport boolean default false,
  p_additional_info text default ''
)
returns public.customer_bookings
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  price integer;
  vehicle_data jsonb := '{}'::jsonb;
  profile_data public.profiles;
  preference_data jsonb := '{}'::jsonb;
  result public.customer_bookings;
  history_id uuid;
begin
  if uid is null or auth.role() <> 'authenticated' then raise exception 'Authentication required.' using errcode='42501'; end if;
  if not exists (select 1 from public.user_roles where user_id=uid and role='customer') then raise exception 'My OVR customer account required.' using errcode='42501'; end if;
  if p_service_type not in ('personal_return','vehicle_only') then raise exception 'Service type is invalid.' using errcode='22023'; end if;
  if length(trim(coalesce(p_origin_label,''))) not between 4 and 300 or length(trim(coalesce(p_destination_label,''))) not between 4 and 300 then raise exception 'Address is invalid.' using errcode='22023'; end if;
  if jsonb_typeof(p_origin_point) <> 'object' or jsonb_typeof(p_destination_point) <> 'object' or jsonb_typeof(p_route_geometry) <> 'object' or octet_length(p_route_geometry::text) > 1000000 then raise exception 'Route geometry is invalid.' using errcode='22023'; end if;
  if p_distance_meters not between 1 and 300000 or p_duration_seconds not between 1 and 2999 then raise exception 'The route is outside the OVR service area.' using errcode='22023'; end if;
  if p_pickup_at < now() + interval '2 hours' then raise exception 'Pickup must be booked at least 2 hours ahead.' using errcode='22023'; end if;
  select * into profile_data from public.profiles where id=uid;
  if not found then raise exception 'Customer profile is not available.' using errcode='P0002'; end if;
  select coalesce(onboarding_answers,'{}'::jsonb) into preference_data from public.customer_preferences where user_id=uid;
  if p_vehicle_id is not null then
    select jsonb_build_object('label',label,'make',make,'model',model,'year',year,'color',color,'transmission',transmission)
      into vehicle_data from public.customer_vehicles where id=p_vehicle_id and user_id=uid;
    if not found then raise exception 'The selected vehicle does not belong to this account.' using errcode='42501'; end if;
  end if;
  if p_service_type='vehicle_only' then price := null;
  elsif p_duration_seconds < 900 then price := 1490;
  elsif p_duration_seconds <= 1200 then price := 2490;
  elsif p_duration_seconds <= 1740 then price := 3990;
  else price := 6900;
  end if;
  insert into public.customer_bookings(user_id,vehicle_id,service_type,status,origin_label,destination_label,origin_point,destination_point,route_geometry,distance_meters,duration_seconds,estimated_price_cents,pickup_at,allow_foldable_transport,vehicle_snapshot,customer_first_name,customer_last_name,customer_email,customer_phone,preferred_valet,additional_info)
    values(uid,p_vehicle_id,p_service_type,'pending_validation',trim(p_origin_label),trim(p_destination_label),p_origin_point,p_destination_point,p_route_geometry,p_distance_meters,p_duration_seconds,price,p_pickup_at,coalesce(p_allow_foldable_transport,false),vehicle_data,profile_data.first_name,profile_data.last_name,profile_data.email,profile_data.phone,coalesce(preference_data->>'valet_gender','no_preference'),left(trim(coalesce(p_additional_info,'')),2000))
    returning * into result;
  insert into public.customer_booking_status_history(booking_id,actor_user_id,status) values(result.id,uid,result.status) returning id into history_id;
  insert into public.customer_booking_email_outbox(booking_id,event_id,event_type) values(result.id,history_id,'booking_created');
  insert into public.admin_notifications(notification_type,user_id,account_type,payload)
    values('customer_booking',uid,'customer',jsonb_build_object('booking_id',result.id,'reservation_number',result.reservation_number,'pickup_at',result.pickup_at,'origin',result.origin_label,'destination',result.destination_label));
  return result;
end;
$$;
revoke all on function public.create_my_ovr_booking(text,text,text,jsonb,jsonb,jsonb,integer,integer,timestamptz,uuid,boolean,text) from public,anon;
revoke all on function public.create_my_ovr_booking(text,text,text,jsonb,jsonb,jsonb,integer,integer,timestamptz,uuid,boolean) from public,anon,authenticated;
grant execute on function public.create_my_ovr_booking(text,text,text,jsonb,jsonb,jsonb,integer,integer,timestamptz,uuid,boolean,text) to authenticated;

create or replace function public.admin_update_customer_booking(p_booking_id uuid,p_new_status text,p_reason text default '')
returns jsonb language plpgsql security definer set search_path='' as $$
declare current_booking public.customer_bookings; updated_booking public.customer_bookings; history_id uuid; clean_reason text := left(trim(coalesce(p_reason,'')),2000);
begin
  if auth.role() <> 'authenticated' or not public.is_ovr_admin() then raise exception 'Administrator access required.' using errcode='42501'; end if;
  if p_new_status not in ('under_review','accepted','refused') then raise exception 'Invalid booking action.' using errcode='22023'; end if;
  if p_new_status='refused' and length(clean_reason)<3 then raise exception 'A refusal reason is required.' using errcode='22023'; end if;
  select * into current_booking from public.customer_bookings where id=p_booking_id for update;
  if not found then raise exception 'Booking not found.' using errcode='P0002'; end if;
  if current_booking.status not in ('pending_validation','under_review') then
    return jsonb_build_object('changed',false,'status',current_booking.status,'reservation_number',current_booking.reservation_number);
  end if;
  if current_booking.status=p_new_status then
    return jsonb_build_object('changed',false,'status',current_booking.status,'reservation_number',current_booking.reservation_number);
  end if;
  update public.customer_bookings set status=p_new_status,decline_reason=case when p_new_status='refused' then clean_reason else '' end,updated_at=now()
    where id=p_booking_id returning * into updated_booking;
  insert into public.customer_booking_status_history(booking_id,actor_user_id,status,reason) values(p_booking_id,auth.uid(),p_new_status,clean_reason) returning id into history_id;
  insert into public.customer_booking_email_outbox(booking_id,event_id,event_type) values(p_booking_id,history_id,'status_changed');
  return jsonb_build_object('changed',true,'status',updated_booking.status,'reservation_number',updated_booking.reservation_number,'outbox_id',(select id from public.customer_booking_email_outbox where event_id=history_id));
end;
$$;
revoke all on function public.admin_update_customer_booking(uuid,text,text) from public,anon;
grant execute on function public.admin_update_customer_booking(uuid,text,text) to authenticated;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='customer_bookings' and policyname='customer_bookings_select_admin') then
    create policy customer_bookings_select_admin on public.customer_bookings for select to authenticated using ((select public.is_ovr_admin()));
  end if;
end $$;
grant select on public.customer_bookings to authenticated;

do $$ begin
  if exists (select 1 from pg_publication where pubname='supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='customer_bookings') then
    execute 'alter publication supabase_realtime add table public.customer_bookings';
  end if;
end $$;

commit;
