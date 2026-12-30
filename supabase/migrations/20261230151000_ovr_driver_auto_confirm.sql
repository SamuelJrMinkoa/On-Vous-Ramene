begin;
set local lock_timeout='5s';

-- Only a fully-settled Stripe booking is a new self-dispatch offer. Older
-- on-site bookings remain available to the existing manual admin workflow.
create function ovr_driver_dispatch.auto_paid_booking(p_booking_id uuid)
returns boolean language sql stable set search_path='' as $$
 select exists (
  select 1 from public.customer_bookings b
  join public.myovr_stripe_checkout_attempts a on a.booking_id=b.id
  where b.id=p_booking_id and b.payment_method='card_online' and b.payment_status='paid_online'
    and b.estimated_price_cents>0 and b.amount_paid_cents=b.estimated_price_cents
    and b.payment_received_at is not null and b.payment_reference is not null
    and a.state='paid_online' and a.amount_cents=b.estimated_price_cents and a.refunded_cents=0
    and a.payment_intent_id=b.payment_reference
 );
$$;

create function ovr_driver_dispatch.dispatch_ready_driver(p_driver_id uuid)
returns boolean language sql stable set search_path='' as $$
 select coalesce(ovr_driver_dispatch.driver_eligible(p_driver_id),false) and exists(
  select 1 from public.ovr_driver_profiles p
  join storage.objects o on o.bucket_id='ovr-driver-portraits'
   and o.name=p.user_id::text||'/portrait.jpg' and o.owner_id=p.user_id::text
  where p.user_id=p_driver_id and p.archived_at is null and btrim(p.first_name)<>''
    and o.metadata->>'mimetype'='image/jpeg'
    and case when o.metadata->>'size' ~ '^[0-9]{1,8}$'
       then (o.metadata->>'size')::integer between 1 and 2097152 else false end
 );
$$;

-- Actual pickup and estimated journey duration, rounded to the displayed minute.
-- An in-progress journey or an assigned open journey with missing timing blocks
-- further assignment conservatively. Does not invent a travel/recovery buffer.
create function ovr_driver_dispatch.driver_schedule_conflict(p_driver_id uuid,p_booking_id uuid,p_pickup timestamptz,p_duration integer)
returns boolean language sql stable set search_path='' as $$
 select p_pickup is null or not isfinite(p_pickup) or p_duration is null or p_duration<=0 or exists(
  select 1 from ovr_driver_dispatch.responses r
  join public.customer_bookings b on b.id=r.booking_id
  where r.driver_id=p_driver_id and r.decision='accepted' and b.id<>p_booking_id
    and b.status in ('pending_validation','under_review','accepted','in_progress')
    and (b.status='in_progress' or b.pickup_at is null or not isfinite(b.pickup_at)
      or b.duration_seconds is null or b.duration_seconds<=0
      or (b.pickup_at < p_pickup + ceil(p_duration/60.0)*interval '1 minute'
          and b.pickup_at + ceil(b.duration_seconds/60.0)*interval '1 minute' > p_pickup))
 );
$$;
revoke all on function ovr_driver_dispatch.auto_paid_booking(uuid),
 ovr_driver_dispatch.dispatch_ready_driver(uuid),
 ovr_driver_dispatch.driver_schedule_conflict(uuid,uuid,timestamptz,integer)
 from public,anon,authenticated,service_role;

create or replace function public.ovr_driver_myovr_requests() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_driver uuid:=auth.uid();
begin
 if v_driver is null or not coalesce(public.ovr_driver_secret_unlocked(),false)
    or not ovr_driver_dispatch.driver_eligible(v_driver) then
   raise exception 'Profil chauffeur actif requis' using errcode='42501';
 end if;
 return (
   select coalesce(jsonb_agg(to_jsonb(d) order by d.pickup_at,d.booking_id),'[]'::jsonb)
   from (
     select b.id as booking_id,b.reservation_number,b.pickup_at,b.origin_label,b.destination_label,b.service_type,
       b.status as booking_status,b.distance_meters,b.duration_seconds,b.created_at,
       case when i.decision='accepted' then 'accepted' else 'available' end as state,
       coalesce(i.assignment_source='admin',false) as assigned_by_admin,'myovr'::text as source
     from public.customer_bookings b
     left join ovr_driver_dispatch.responses i on i.booking_id=b.id and i.driver_id=v_driver
     where b.pickup_at>now() and b.status in ('pending_validation','under_review','accepted')
       and coalesce(i.decision,'')<>'rejected'
       and not exists(select 1 from ovr_driver_dispatch.responses r
         where r.booking_id=b.id and r.decision='accepted' and r.driver_id<>v_driver)
       and (i.decision='accepted' or (
         b.status in ('pending_validation','under_review') and b.user_id<>v_driver
         and ovr_driver_dispatch.dispatch_ready_driver(v_driver)
         and ovr_driver_dispatch.auto_paid_booking(b.id)
         and not ovr_driver_dispatch.driver_schedule_conflict(v_driver,b.id,b.pickup_at,b.duration_seconds)
       ))
     order by b.pickup_at,b.id limit 100
   ) d
 );
end $$;

create or replace function public.ovr_driver_respond_myovr_request(p_booking_id uuid,p_decision text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_driver uuid:=auth.uid(); b public.customer_bookings%rowtype; v_winner uuid; v_previous text; v_history uuid;
begin
 if p_decision is null or p_decision not in ('accept','reject') then
  raise exception 'Choix de réponse invalide' using errcode='22023';end if;
 if v_driver is null or not coalesce(public.ovr_driver_secret_unlocked(),false)
    or not ovr_driver_dispatch.driver_eligible(v_driver) then
  raise exception 'Profil chauffeur actif requis' using errcode='42501';end if;
 -- Same lock order as manual assignment and Stripe settlement: booking first.
 select * into b from public.customer_bookings where id=p_booking_id for update;
 if not found or b.status not in ('pending_validation','under_review','accepted') or b.pickup_at is null
    or b.pickup_at<=clock_timestamp() then return jsonb_build_object('state','unavailable');end if;
 -- Serialize assignments to this chauffeur, even for two different bookings.
 perform 1 from public.ovr_driver_profiles where user_id=v_driver and state='active' and photo_status='approved' and archived_at is null for update;
 if not found or not ovr_driver_dispatch.driver_eligible(v_driver)
    or not coalesce(public.ovr_driver_secret_unlocked(),false) then
  raise exception 'Profil chauffeur actif requis' using errcode='42501';end if;
 select driver_id into v_winner from ovr_driver_dispatch.responses where booking_id=b.id and decision='accepted';
 if v_winner is not null then
  -- A replay can read the original result, but cannot confirm a preexisting
  -- manually-assigned booking, or queue another status/email event.
  return case when v_winner=v_driver and p_decision='accept' then jsonb_build_object('state','accepted','booking_status',b.status)
   else jsonb_build_object('state','unavailable') end;
 end if;
 if b.status not in ('pending_validation','under_review') or b.user_id=v_driver
    or not ovr_driver_dispatch.auto_paid_booking(b.id)
    or not ovr_driver_dispatch.dispatch_ready_driver(v_driver) then
  return jsonb_build_object('state','unavailable');end if;
 select decision into v_previous from ovr_driver_dispatch.responses where booking_id=b.id and driver_id=v_driver;
 if v_previous='rejected' then
  return jsonb_build_object('state',case when p_decision='reject' then 'rejected' else 'unavailable' end);
 end if;
 if p_decision='reject' then
  insert into ovr_driver_dispatch.responses(booking_id,driver_id,decision) values(b.id,v_driver,'rejected');
  return jsonb_build_object('state','rejected');
 end if;
 if ovr_driver_dispatch.driver_schedule_conflict(v_driver,b.id,b.pickup_at,b.duration_seconds) then
  return jsonb_build_object('state','unavailable');end if;
 -- Assignment, acceptance guard, status history and existing confirmation outbox
 -- run in ONE transaction. Any failure rolls all four back; the existing unique
 -- index prevents two accepted drivers. The existing outbox trigger queues email
 -- after commit; repeated acceptance never creates another history/outbox event.
 insert into ovr_driver_dispatch.responses(booking_id,driver_id,decision,assignment_source)
 values(b.id,v_driver,'accepted','driver');
 update public.customer_bookings set status='accepted',decline_reason='',updated_at=now() where id=b.id;
 insert into public.customer_booking_status_history(booking_id,actor_user_id,status,reason)
 values(b.id,v_driver,'accepted','Confirmation automatique par le chauffeur') returning id into v_history;
 insert into public.customer_booking_email_outbox(booking_id,event_id,event_type)
 values(b.id,v_history,'status_changed');
 return jsonb_build_object('state','accepted','booking_status','accepted');
end $$;

create or replace function public.ovr_admin_myovr_assignment_options(p_booking_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare b public.customer_bookings; winner jsonb;
begin
 if auth.uid() is null or not coalesce(public.is_ovr_admin(),false) then
  raise exception 'Accès administrateur requis' using errcode='42501';end if;
 select * into b from public.customer_bookings where id=p_booking_id;
 if not found then return jsonb_build_object('state','unavailable');end if;
 select jsonb_build_object('driver_id',r.driver_id,'name',coalesce(nullif(btrim(concat_ws(' ',p.first_name,p.last_name)),''),'Chauffeur OVR'),
  'source',r.assignment_source,'active',ovr_driver_dispatch.driver_eligible(r.driver_id)) into winner
 from ovr_driver_dispatch.responses r left join public.ovr_driver_profiles p on p.user_id=r.driver_id
 where r.booking_id=b.id and r.decision='accepted';
 if winner is not null then return jsonb_build_object('state','assigned','driver',winner);end if;
 if b.pickup_at is null or b.pickup_at<=now() or b.status not in ('pending_validation','under_review','accepted')
  or (b.payment_method='card_online' and not ovr_driver_dispatch.auto_paid_booking(b.id)) then
  return jsonb_build_object('state','unavailable');end if;
 return jsonb_build_object('state','available','drivers',(
  select coalesce(jsonb_agg(jsonb_build_object('driver_id',p.user_id,
    'name',coalesce(nullif(btrim(concat_ws(' ',p.first_name,p.last_name)),''),'Chauffeur OVR'))
    order by p.first_name,p.last_name,p.user_id),'[]'::jsonb)
  from public.ovr_driver_profiles p where p.state='active' and p.photo_status='approved'
   and p.user_id<>b.user_id and ovr_driver_dispatch.driver_eligible(p.user_id) and p.archived_at is null
   and not ovr_driver_dispatch.driver_schedule_conflict(p.user_id,b.id,b.pickup_at,b.duration_seconds)
   and not exists(select 1 from ovr_driver_dispatch.responses r where r.booking_id=b.id and r.driver_id=p.user_id and r.decision='rejected')
 ));
end $$;

create or replace function public.ovr_admin_assign_myovr_driver(p_booking_id uuid,p_driver_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); b public.customer_bookings; winner uuid;
begin
 if actor is null or not coalesce(public.is_ovr_admin(),false) then
  raise exception 'Accès administrateur requis' using errcode='42501';end if;
 select * into b from public.customer_bookings where id=p_booking_id for update;
 if not found or b.pickup_at is null or b.pickup_at<=clock_timestamp()
   or b.status not in ('pending_validation','under_review','accepted') then
  return jsonb_build_object('state','unavailable');end if;
 select driver_id into winner from ovr_driver_dispatch.responses where booking_id=b.id and decision='accepted';
 if winner is not null then return jsonb_build_object('state',case when winner=p_driver_id then 'assigned' else 'conflict' end);end if;
 -- Booking lock -> driver lock: same order and lock strength as auto-accept.
 perform 1 from public.ovr_driver_profiles where user_id=p_driver_id and state='active' and photo_status='approved' and archived_at is null for update;
 if not found or not coalesce(ovr_driver_dispatch.driver_eligible(p_driver_id),false) then
  return jsonb_build_object('state','driver_ineligible');end if;
 if exists(select 1 from ovr_driver_dispatch.responses where booking_id=b.id and driver_id=p_driver_id and decision='rejected') then
  return jsonb_build_object('state','driver_declined');end if;
 if p_driver_id=b.user_id or (b.payment_method='card_online' and not ovr_driver_dispatch.auto_paid_booking(b.id))
   or ovr_driver_dispatch.driver_schedule_conflict(p_driver_id,b.id,b.pickup_at,b.duration_seconds) then
  return jsonb_build_object('state','driver_unavailable');end if;
 insert into ovr_driver_dispatch.responses(booking_id,driver_id,decision,assignment_source,assigned_by)
 values(b.id,p_driver_id,'accepted','admin',actor);
 -- Manual assignment remains distinct from admin confirmation.
 return jsonb_build_object('state','assigned');
end $$;

revoke all on function public.ovr_driver_myovr_requests(),public.ovr_driver_respond_myovr_request(uuid,text),
 public.ovr_admin_myovr_assignment_options(uuid),public.ovr_admin_assign_myovr_driver(uuid,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_myovr_requests(),public.ovr_driver_respond_myovr_request(uuid,text),
 public.ovr_admin_myovr_assignment_options(uuid),public.ovr_admin_assign_myovr_driver(uuid,uuid) to authenticated;

-- Existing status trigger wakes all eligible dashboards upon successful payment
-- promotion/acceptance; also wake on a payment-only change (without exposing data).
create trigger ovr_driver_inbox_payment_change after update of payment_status,payment_reference,amount_paid_cents
 on public.customer_bookings for each row when (old.status=new.status and new.status in ('pending_validation','under_review','accepted')
  and (old.payment_status,old.payment_reference,old.amount_paid_cents) is distinct from (new.payment_status,new.payment_reference,new.amount_paid_cents))
 execute function ovr_driver_dispatch.bump_inbox_signal();
notify pgrst,'reload schema';
commit;
