-- Persist booking consent evidence and allow customers to cancel their own unprocessed requests.
-- Existing bookings remain untouched and have no retroactive consent record.
begin;

create table if not exists public.customer_booking_consents (
  booking_id uuid primary key references public.customer_bookings(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  terms_version text not null,
  terms_accepted_at timestamptz not null default now(),
  privacy_version text not null,
  privacy_accepted_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint customer_booking_consents_versions_check
    check (length(terms_version) between 1 and 80 and length(privacy_version) between 1 and 80)
);

alter table public.customer_booking_consents enable row level security;
revoke all on public.customer_booking_consents from public, anon, authenticated;
grant select on public.customer_booking_consents to authenticated;

do $$ begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'customer_booking_consents'
      and policyname = 'customer_booking_consents_select_self'
  ) then
    create policy customer_booking_consents_select_self
      on public.customer_booking_consents for select to authenticated
      using (user_id = (select auth.uid()));
  end if;
end $$;

-- Replace direct client execution of the old RPC with an atomic consent-aware wrapper.
revoke all on function public.create_my_ovr_booking(text,text,text,jsonb,jsonb,jsonb,integer,integer,timestamptz,uuid,boolean)
  from public, anon, authenticated;

create or replace function public.create_my_ovr_booking_with_consents(
  p_service_type text,
  p_origin_label text,
  p_destination_label text,
  p_origin_point jsonb,
  p_destination_point jsonb,
  p_route_geometry jsonb,
  p_distance_meters integer,
  p_duration_seconds integer,
  p_pickup_at timestamptz,
  p_vehicle_id uuid,
  p_allow_foldable_transport boolean,
  p_terms_accepted boolean,
  p_terms_version text,
  p_privacy_accepted boolean,
  p_privacy_version text
)
returns public.customer_bookings
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  result public.customer_bookings;
  consent_time timestamptz := statement_timestamp();
begin
  if uid is null or auth.role() <> 'authenticated' then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;
  if p_terms_accepted is distinct from true or p_privacy_accepted is distinct from true then
    raise exception 'Both booking consents are required.' using errcode = '22023';
  end if;
  if p_terms_version is distinct from 'OVR-CGV-2026-12-14'
     or p_privacy_version is distinct from 'OVR-PRIVACY-2026-12-14' then
    raise exception 'The booking documents must be reviewed again.' using errcode = '22023';
  end if;

  select public.create_my_ovr_booking(
    p_service_type, p_origin_label, p_destination_label, p_origin_point, p_destination_point,
    p_route_geometry, p_distance_meters, p_duration_seconds, p_pickup_at, p_vehicle_id,
    p_allow_foldable_transport
  ) into result;

  insert into public.customer_booking_consents(
    booking_id, user_id, terms_version, terms_accepted_at, privacy_version, privacy_accepted_at
  ) values (
    result.id, uid, p_terms_version, consent_time, p_privacy_version, consent_time
  );

  return result;
end;
$$;

revoke all on function public.create_my_ovr_booking_with_consents(text,text,text,jsonb,jsonb,jsonb,integer,integer,timestamptz,uuid,boolean,boolean,text,boolean,text)
  from public, anon;
grant execute on function public.create_my_ovr_booking_with_consents(text,text,text,jsonb,jsonb,jsonb,integer,integer,timestamptz,uuid,boolean,boolean,text,boolean,text)
  to authenticated;

create or replace function public.cancel_my_ovr_booking(p_booking_id uuid)
returns public.customer_bookings
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  result public.customer_bookings;
begin
  if uid is null or auth.role() <> 'authenticated' then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  update public.customer_bookings
     set status = 'cancelled', updated_at = statement_timestamp()
   where id = p_booking_id
     and user_id = uid
     and status in ('requested', 'needs_manual_quote')
   returning * into result;

  if not found then
    raise exception 'The request does not exist or can no longer be cancelled.' using errcode = 'P0002';
  end if;

  return result;
end;
$$;

revoke all on function public.cancel_my_ovr_booking(uuid) from public, anon;
grant execute on function public.cancel_my_ovr_booking(uuid) to authenticated;

commit;
