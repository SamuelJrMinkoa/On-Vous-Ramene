-- myOVR on-site payment capture. Additive and preserves all existing bookings.
begin;

alter table public.customer_bookings
  add column if not exists payment_method text,
  add column if not exists payment_status text not null default 'due_on_site',
  add column if not exists amount_paid_cents integer not null default 0,
  add column if not exists payment_received_at timestamptz,
  add column if not exists payment_reference text;

update public.customer_bookings
set payment_status = case when coalesce(payment_status,'') = '' then 'due_on_site' else payment_status end
where payment_status is null or payment_status = '';

alter table public.customer_bookings drop constraint if exists customer_bookings_payment_method_check;
alter table public.customer_bookings add constraint customer_bookings_payment_method_check
  check (payment_method is null or payment_method in ('card_on_site','cash_on_site'));
alter table public.customer_bookings drop constraint if exists customer_bookings_payment_status_check;
alter table public.customer_bookings add constraint customer_bookings_payment_status_check
  check (payment_status in ('due_on_site','paid_card_on_site','paid_cash_on_site','partially_paid','failed','authorized','cancelled','refunded'));
alter table public.customer_bookings drop constraint if exists customer_bookings_amount_paid_check;
alter table public.customer_bookings add constraint customer_bookings_amount_paid_check check (amount_paid_cents >= 0);

create table if not exists public.customer_booking_payment_history (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.customer_bookings(id) on delete cascade,
  admin_user_id uuid not null references auth.users(id) on delete restrict,
  payment_method text not null check (payment_method in ('card_on_site','cash_on_site')),
  amount_cents integer not null check (amount_cents > 0),
  payment_status text not null check (payment_status in ('partially_paid','paid_card_on_site','paid_cash_on_site')),
  reference text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists customer_booking_payment_history_booking_idx on public.customer_booking_payment_history(booking_id, created_at);
alter table public.customer_booking_payment_history enable row level security;
revoke all on public.customer_booking_payment_history from public, anon, authenticated;
grant select on public.customer_booking_payment_history to authenticated;
drop policy if exists customer_booking_payment_history_owner_admin_read on public.customer_booking_payment_history;
create policy customer_booking_payment_history_owner_admin_read on public.customer_booking_payment_history
  for select to authenticated using (
    exists (select 1 from public.customer_bookings b where b.id=booking_id and b.user_id=(select auth.uid()))
    or (select public.is_ovr_admin())
  );

-- Keep the existing consent-checked creation path and add a required payment method.
create or replace function public.create_my_ovr_booking_with_consents(
  p_service_type text, p_origin_label text, p_destination_label text,
  p_origin_point jsonb, p_destination_point jsonb, p_route_geometry jsonb,
  p_distance_meters integer, p_duration_seconds integer, p_pickup_at timestamptz,
  p_vehicle_id uuid, p_allow_foldable_transport boolean, p_additional_info text,
  p_terms_accepted boolean, p_terms_version text, p_privacy_accepted boolean,
  p_privacy_version text, p_payment_method text
)
returns public.customer_bookings
language plpgsql security definer set search_path = '' as $$
declare result public.customer_bookings;
begin
  if auth.uid() is null or auth.role() <> 'authenticated' then raise exception 'Authentication required.' using errcode='42501'; end if;
  if p_payment_method not in ('card_on_site','cash_on_site') then raise exception 'A valid on-site payment method is required.' using errcode='22023'; end if;
  if not p_terms_accepted or not p_privacy_accepted
     or p_terms_version is distinct from 'cgv-ovr-experimentation-2026-11-v1'
     or p_privacy_version is distinct from 'privacy-ovr-2026-12-v1' then
    raise exception 'Both legal documents must be accepted.' using errcode='22023';
  end if;
  result := public.create_my_ovr_booking_with_consents(
    p_service_type,p_origin_label,p_destination_label,p_origin_point,p_destination_point,p_route_geometry,
    p_distance_meters,p_duration_seconds,p_pickup_at,p_vehicle_id,p_allow_foldable_transport,p_additional_info,
    p_terms_accepted,p_terms_version,p_privacy_accepted,p_privacy_version
  );
  update public.customer_bookings set payment_method=p_payment_method, payment_status='due_on_site', amount_paid_cents=0,
    updated_at=now()
  where id=result.id and user_id=auth.uid() returning * into result;
  update public.admin_notifications set payload=payload || jsonb_build_object(
    'payment_method',p_payment_method,'payment_status','due_on_site','amount_cents',result.estimated_price_cents
  ) where notification_type='customer_booking' and payload->>'booking_id'=result.id::text;
  return result;
end;
$$;
revoke all on function public.create_my_ovr_booking_with_consents(text,text,text,jsonb,jsonb,jsonb,integer,integer,timestamptz,uuid,boolean,text,boolean,text,boolean,text,text) from public,anon;
grant execute on function public.create_my_ovr_booking_with_consents(text,text,text,jsonb,jsonb,jsonb,integer,integer,timestamptz,uuid,boolean,text,boolean,text,boolean,text,text) to authenticated;

create or replace function public.admin_record_customer_booking_payment(
  p_booking_id uuid, p_amount_cents integer, p_payment_method text, p_reference text default ''
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.customer_bookings; paid integer; due integer; state text; clean_reference text := left(trim(coalesce(p_reference,'')),160);
begin
  if auth.role()<>'authenticated' or not public.is_ovr_admin() then raise exception 'Administrator access required.' using errcode='42501'; end if;
  if p_amount_cents is null or p_amount_cents<=0 or p_payment_method not in ('card_on_site','cash_on_site') then raise exception 'Invalid payment details.' using errcode='22023'; end if;
  select * into b from public.customer_bookings where id=p_booking_id for update;
  if not found then raise exception 'Booking not found.' using errcode='P0002'; end if;
  if b.estimated_price_cents is null then raise exception 'Booking total is not available.' using errcode='22023'; end if;
  paid:=coalesce(b.amount_paid_cents,0); due:=b.estimated_price_cents-paid;
  if due<=0 then raise exception 'The booking has already been fully paid.' using errcode='23505'; end if;
  if p_amount_cents>due then raise exception 'Payment exceeds the remaining balance.' using errcode='22023'; end if;
  if paid+p_amount_cents>=b.estimated_price_cents then state:=case p_payment_method when 'card_on_site' then 'paid_card_on_site' else 'paid_cash_on_site' end;
  else state:='partially_paid'; end if;
  insert into public.customer_booking_payment_history(booking_id,admin_user_id,payment_method,amount_cents,payment_status,reference)
    values(b.id,auth.uid(),p_payment_method,p_amount_cents,state,clean_reference);
  update public.customer_bookings set amount_paid_cents=paid+p_amount_cents,payment_method=case when state='partially_paid' then p_payment_method else p_payment_method end,
    payment_status=state,payment_received_at=now(),payment_reference=clean_reference,updated_at=now() where id=b.id;
  return jsonb_build_object('payment_status',state,'amount_paid_cents',paid+p_amount_cents,'balance_cents',greatest(0,b.estimated_price_cents-paid-p_amount_cents));
end;
$$;
revoke all on function public.admin_record_customer_booking_payment(uuid,integer,text,text) from public,anon;
grant execute on function public.admin_record_customer_booking_payment(uuid,integer,text,text) to authenticated;

create or replace function public.admin_update_customer_booking(p_booking_id uuid,p_new_status text,p_reason text default '')
returns jsonb language plpgsql security definer set search_path='' as $$
declare current_booking public.customer_bookings; updated_booking public.customer_bookings; history_id uuid; clean_reason text := left(trim(coalesce(p_reason,'')),2000);
begin
  if auth.role()<>'authenticated' or not public.is_ovr_admin() then raise exception 'Administrator access required.' using errcode='42501'; end if;
  if p_new_status not in ('under_review','accepted','refused','in_progress','completed','cancelled') then raise exception 'Invalid booking action.' using errcode='22023'; end if;
  if p_new_status='refused' and length(clean_reason)<3 then raise exception 'A refusal reason is required.' using errcode='22023'; end if;
  select * into current_booking from public.customer_bookings where id=p_booking_id for update;
  if not found then raise exception 'Booking not found.' using errcode='P0002'; end if;
  if current_booking.status=p_new_status then return jsonb_build_object('changed',false,'status',current_booking.status,'reservation_number',current_booking.reservation_number); end if;
  if (p_new_status='under_review' and current_booking.status not in ('pending_validation','under_review'))
    or (p_new_status='accepted' and current_booking.status not in ('pending_validation','under_review'))
    or (p_new_status='refused' and current_booking.status not in ('pending_validation','under_review'))
    or (p_new_status='in_progress' and current_booking.status not in ('accepted','in_progress'))
    or (p_new_status='completed' and current_booking.status not in ('in_progress','accepted','completed'))
    or (p_new_status='cancelled' and current_booking.status not in ('pending_validation','under_review','accepted')) then
    raise exception 'Invalid booking status transition.' using errcode='22023';
  end if;
  update public.customer_bookings set status=p_new_status,decline_reason=case when p_new_status='refused' then clean_reason else '' end,updated_at=now() where id=p_booking_id returning * into updated_booking;
  insert into public.customer_booking_status_history(booking_id,actor_user_id,status,reason) values(p_booking_id,auth.uid(),p_new_status,clean_reason) returning id into history_id;
  insert into public.customer_booking_email_outbox(booking_id,event_id,event_type) values(p_booking_id,history_id,'status_changed');
  return jsonb_build_object('changed',true,'status',updated_booking.status,'reservation_number',updated_booking.reservation_number,'outbox_id',(select id from public.customer_booking_email_outbox where event_id=history_id));
end;
$$;
revoke all on function public.admin_update_customer_booking(uuid,text,text) from public,anon;
grant execute on function public.admin_update_customer_booking(uuid,text,text) to authenticated;

commit;
