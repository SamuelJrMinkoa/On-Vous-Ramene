-- OVR My account booking consents and customer cancellation.
-- Additive: preserves existing bookings; old rows retain NULL consent fields.
begin;

alter table public.customer_bookings
  add column if not exists terms_accepted_at timestamptz,
  add column if not exists terms_version text,
  add column if not exists privacy_accepted_at timestamptz,
  add column if not exists privacy_version text;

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
  p_vehicle_id uuid default null,
  p_allow_foldable_transport boolean default false,
  p_additional_info text default '',
  p_terms_accepted boolean default false,
  p_terms_version text default '',
  p_privacy_accepted boolean default false,
  p_privacy_version text default ''
)
returns public.customer_bookings
language plpgsql security definer set search_path = '' as $$
declare
  result public.customer_bookings;
begin
  if auth.uid() is null or auth.role() <> 'authenticated' then
    raise exception 'Authentication required.' using errcode='42501';
  end if;
  if not p_terms_accepted or not p_privacy_accepted
     or p_terms_version is distinct from 'cgv-ovr-experimentation-2026-11-v1'
     or p_privacy_version is distinct from 'privacy-ovr-2026-12-v1' then
    raise exception 'Both legal documents must be accepted.' using errcode='22023';
  end if;

  result := public.create_my_ovr_booking(
    p_service_type,p_origin_label,p_destination_label,p_origin_point,p_destination_point,
    p_route_geometry,p_distance_meters,p_duration_seconds,p_pickup_at,p_vehicle_id,
    p_allow_foldable_transport,p_additional_info
  );
  update public.customer_bookings
    set terms_accepted_at=now(), terms_version=left(trim(p_terms_version),100),
        privacy_accepted_at=now(), privacy_version=left(trim(p_privacy_version),100)
    where id=result.id and user_id=auth.uid()
    returning * into result;
  return result;
end;
$$;
revoke all on function public.create_my_ovr_booking_with_consents(text,text,text,jsonb,jsonb,jsonb,integer,integer,timestamptz,uuid,boolean,text,boolean,text,boolean,text) from public,anon;
grant execute on function public.create_my_ovr_booking_with_consents(text,text,text,jsonb,jsonb,jsonb,integer,integer,timestamptz,uuid,boolean,text,boolean,text,boolean,text) to authenticated;
revoke all on function public.create_my_ovr_booking(text,text,text,jsonb,jsonb,jsonb,integer,integer,timestamptz,uuid,boolean,text) from public,anon,authenticated;

create or replace function public.cancel_my_ovr_booking(p_booking_id uuid)
returns public.customer_bookings
language plpgsql security definer set search_path = '' as $$
declare
  current_booking public.customer_bookings;
  result public.customer_bookings;
  history_id uuid;
begin
  if auth.uid() is null or auth.role() <> 'authenticated' then
    raise exception 'Authentication required.' using errcode='42501';
  end if;
  select * into current_booking from public.customer_bookings
    where id=p_booking_id and user_id=auth.uid() for update;
  if not found then raise exception 'Booking not found.' using errcode='P0002'; end if;
  if current_booking.status not in ('pending_validation','under_review') then
    raise exception 'Cette demande ne peut plus être annulée depuis My OVR. Contactez OVR.' using errcode='22023';
  end if;
  update public.customer_bookings set status='cancelled',updated_at=now()
    where id=p_booking_id and user_id=auth.uid() returning * into result;
  insert into public.customer_booking_status_history(booking_id,actor_user_id,status,reason)
    values(p_booking_id,auth.uid(),'cancelled','Annulation demandée par le client') returning id into history_id;
  insert into public.customer_booking_email_outbox(booking_id,event_id,event_type)
    values(p_booking_id,history_id,'status_changed');
  return result;
end;
$$;
revoke all on function public.cancel_my_ovr_booking(uuid) from public,anon;
grant execute on function public.cancel_my_ovr_booking(uuid) to authenticated;

commit;
