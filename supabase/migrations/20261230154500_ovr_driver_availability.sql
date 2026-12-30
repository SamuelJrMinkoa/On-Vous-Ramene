begin;
set local lock_timeout='5s';

-- A separate availability preference, never an account state or document status.
-- Rows are created only by an owner's explicit choice; existing active drivers
-- default ONLINE. No production rows are backfilled or rewritten.
create table ovr_driver_dispatch.driver_availability(
 driver_id uuid primary key references auth.users(id) on delete cascade,
 online boolean not null default true,
 updated_at timestamptz not null default now()
);
alter table ovr_driver_dispatch.driver_availability enable row level security;
revoke all on ovr_driver_dispatch.driver_availability from public,anon,authenticated,service_role;

create function private.ovr_driver_online_for_new_missions(p_driver_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select p_driver_id is not null and coalesce((select a.online
 from ovr_driver_dispatch.driver_availability a where a.driver_id=p_driver_id),true);
$$;
revoke all on function private.ovr_driver_online_for_new_missions(uuid) from public,anon,authenticated,service_role;

create function public.ovr_driver_availability() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare d uuid:=auth.uid();
begin
 if d is null or not coalesce(public.ovr_driver_secret_unlocked(),false)
    or not coalesce(ovr_driver_dispatch.driver_eligible(d),false)
    or not exists(select 1 from public.ovr_driver_profiles p where p.user_id=d and p.archived_at is null)
 then raise exception 'Profil chauffeur actif requis' using errcode='42501';end if;
 return jsonb_build_object('online',private.ovr_driver_online_for_new_missions(d) and coalesce(private.ovr_driver_new_assignments_allowed(d),false),
  'eligible',coalesce(private.ovr_driver_new_assignments_allowed(d),false));
end $$;
create function public.ovr_driver_set_availability(p_online boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare d uuid:=auth.uid();
begin
 if p_online is null then raise exception 'Disponibilité invalide' using errcode='22023';end if;
 if d is null or not coalesce(public.ovr_driver_secret_unlocked(),false)
    or not coalesce(ovr_driver_dispatch.driver_eligible(d),false)
 then raise exception 'Profil chauffeur actif requis' using errcode='42501';end if;
 -- Claim and admin assignment already lock this driver profile FOR UPDATE after
 -- the booking row. The switch takes ONLY the profile lock, never a booking
 -- lock, so availability changes cannot race a new assignment or invert locks.
 perform 1 from public.ovr_driver_profiles where user_id=d and state='active' and photo_status='approved'
   and archived_at is null for update;
 if not found or not coalesce(ovr_driver_dispatch.driver_eligible(d),false)
    or not coalesce(public.ovr_driver_secret_unlocked(),false)
 then raise exception 'Profil chauffeur actif requis' using errcode='42501';end if;
 if p_online and not coalesce(private.ovr_driver_new_assignments_allowed(d),false) then
  raise exception 'Dossier chauffeur incomplet : mise en ligne indisponible' using errcode='42501';end if;
 insert into ovr_driver_dispatch.driver_availability(driver_id,online) values(d,p_online)
 on conflict(driver_id) do update set online=excluded.online,updated_at=now();
 return jsonb_build_object('online',p_online,'eligible',coalesce(private.ovr_driver_new_assignments_allowed(d),false));
end $$;
revoke all on function public.ovr_driver_availability(),public.ovr_driver_set_availability(boolean)
 from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_availability(),public.ovr_driver_set_availability(boolean) to authenticated;

-- Last-line guard for any new accepted response, including a nonstandard server
-- entry point. Existing winners, status updates of the booking and assignment
-- history are deliberately untouched. The other founder-policy guard remains.
create function private.ovr_guard_new_driver_availability() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.decision='accepted' and (tg_op='INSERT' or old.decision is distinct from new.decision
    or old.driver_id is distinct from new.driver_id or old.booking_id is distinct from new.booking_id) then
  perform 1 from public.ovr_driver_profiles where user_id=new.driver_id for share;
  if not found or not private.ovr_driver_online_for_new_missions(new.driver_id) then
    raise exception 'Ce chauffeur est hors ligne : aucune nouvelle mission ne peut être attribuée' using errcode='23514';
  end if;
 end if;
 return new;
end $$;
revoke all on function private.ovr_guard_new_driver_availability() from public,anon,authenticated,service_role;
create trigger ovr_guard_new_driver_availability
 before insert or update of decision,driver_id,booking_id on ovr_driver_dispatch.responses
 for each row execute function private.ovr_guard_new_driver_availability();

-- Requires the founder-policy and founder-offer-filter migrations first.
-- Keep their document eligibility checks. Do not modify driver_eligible: it
-- grants existing assigned access, not availability for new assignments.
CREATE OR REPLACE FUNCTION ovr_driver_dispatch.dispatch_ready_driver(p_driver_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select coalesce(ovr_driver_dispatch.driver_eligible(p_driver_id),false)
 and coalesce(private.ovr_driver_new_assignments_allowed(p_driver_id),false)
 and private.ovr_driver_online_for_new_missions(p_driver_id) and exists(
  select 1 from public.ovr_driver_profiles p
  join storage.objects o on o.bucket_id='ovr-driver-portraits'
   and o.name=p.user_id::text||'/portrait.jpg' and o.owner_id=p.user_id::text
  where p.user_id=p_driver_id and p.archived_at is null and btrim(p.first_name)<>''
    and o.metadata->>'mimetype'='image/jpeg'
    and case when o.metadata->>'size' ~ '^[0-9]{1,8}$'
       then (o.metadata->>'size')::integer between 1 and 2097152 else false end
 );
$function$;

-- Existing assigned winner remains unchanged; only new admin candidates filtered.
CREATE OR REPLACE FUNCTION public.ovr_admin_myovr_assignment_options(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
   and coalesce(private.ovr_driver_new_assignments_allowed(p.user_id),false)
   and private.ovr_driver_online_for_new_missions(p.user_id)
   and not ovr_driver_dispatch.driver_schedule_conflict(p.user_id,b.id,b.pickup_at,b.duration_seconds)
   and not exists(select 1 from ovr_driver_dispatch.responses r where r.booking_id=b.id and r.driver_id=p.user_id and r.decision='rejected')
 ));
end $function$;

-- Manual assignment retains all existing return codes and idempotent winner branch.
CREATE OR REPLACE FUNCTION public.ovr_admin_assign_myovr_driver(p_booking_id uuid, p_driver_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
 if not found or not coalesce(ovr_driver_dispatch.driver_eligible(p_driver_id),false)
    or not coalesce(private.ovr_driver_new_assignments_allowed(p_driver_id),false) then
  return jsonb_build_object('state','driver_ineligible');end if;
 if not private.ovr_driver_online_for_new_missions(p_driver_id) then
  return jsonb_build_object('state','driver_unavailable');end if;
 if exists(select 1 from ovr_driver_dispatch.responses where booking_id=b.id and driver_id=p_driver_id and decision='rejected') then
  return jsonb_build_object('state','driver_declined');end if;
 if p_driver_id=b.user_id or (b.payment_method='card_online' and not ovr_driver_dispatch.auto_paid_booking(b.id))
   or ovr_driver_dispatch.driver_schedule_conflict(p_driver_id,b.id,b.pickup_at,b.duration_seconds) then
  return jsonb_build_object('state','driver_unavailable');end if;
 insert into ovr_driver_dispatch.responses(booking_id,driver_id,decision,assignment_source,assigned_by)
 values(b.id,p_driver_id,'accepted','admin',actor);
 -- Manual assignment remains distinct from admin confirmation.
 return jsonb_build_object('state','assigned');
end $function$;

-- Queue creation, claim, and final verification all use this payload helper.
CREATE OR REPLACE FUNCTION ovr_driver_dispatch.mission_alert_payload(p_booking_id uuid, p_driver_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object('recipient',lower(btrim(u.email)),'pickup_at',b.pickup_at)
 from public.customer_bookings b
 join auth.users u on u.id=p_driver_id
 left join ovr_driver_dispatch.mission_alert_preferences p on p.driver_id=p_driver_id
 where b.id=p_booking_id and b.status in ('pending_validation','under_review')
  and b.pickup_at>now() and b.user_id<>p_driver_id and coalesce(p.enabled,true)
  and length(btrim(coalesce(u.email,''))) between 3 and 254
  and btrim(u.email) ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  and ovr_driver_dispatch.driver_eligible(p_driver_id)
  and coalesce(private.ovr_driver_new_assignments_allowed(p_driver_id),false)
  and private.ovr_driver_online_for_new_missions(p_driver_id)
  and exists(select 1 from public.ovr_driver_profiles d where d.user_id=p_driver_id and d.archived_at is null)
  and ovr_driver_dispatch.auto_paid_booking(b.id)
  and not exists(select 1 from ovr_driver_dispatch.responses r
    where r.booking_id=b.id and (r.decision='accepted' or (r.driver_id=p_driver_id and r.decision='rejected')))
 limit 1;
$function$;

-- Legacy alert mechanism is disabled, but if activated later this common
-- eligibility helper still blocks new alerts and queued recipient disclosure.
CREATE OR REPLACE FUNCTION ovr_driver_dispatch.room_for_request_email(p_booking uuid, p_driver uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select coalesce(private.ovr_driver_new_assignments_allowed(p_driver),false)
 and private.ovr_driver_online_for_new_missions(p_driver)
 and exists (select 1 from public.customer_bookings b
   where b.id=p_booking and b.pickup_at>now() and b.status in ('pending_validation','under_review','accepted'))
 and not exists(select 1 from ovr_driver_dispatch.responses r
   where r.booking_id=p_booking and (r.decision='accepted' or (r.driver_id=p_driver and r.decision='rejected')));
$function$;


-- CREATE OR REPLACE retains existing ACLs.
notify pgrst,'reload schema';
commit;
