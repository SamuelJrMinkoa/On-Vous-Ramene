begin;
set local lock_timeout='5s';
create function public.ovr_driver_myovr_assigned_missions() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_driver uuid:=auth.uid();
begin
 if v_driver is null or not coalesce(public.ovr_driver_secret_unlocked(),false)
    or not coalesce(ovr_driver_dispatch.driver_eligible(v_driver),false)
    or not exists(select 1 from public.ovr_driver_profiles p where p.user_id=v_driver and p.archived_at is null)
 then raise exception 'Profil chauffeur actif requis' using errcode='42501';end if;
 -- Only actual owner assignments; do not share the new-offer LIMIT or gates.
 -- All unresolved own missions remain visible; recent completed (50) are
 -- retained read-only with no route, portrait or payment details. Cancel/refusal history only.
 return (
  select coalesce(jsonb_agg(to_jsonb(d) order by (d.booking_status='completed') asc,(d.booking_status='in_progress') desc,
    case when d.booking_status='completed' then d.pickup_at end desc nulls last,
    case when d.booking_status<>'completed' then d.pickup_at end asc nulls last,d.booking_id),'[]'::jsonb)
  from (
     select b.id as booking_id,b.reservation_number,b.pickup_at,
       case when b.status<>'completed' then b.origin_label else null end as origin_label,
       case when b.status<>'completed' then b.destination_label else null end as destination_label,b.service_type,
       b.status as booking_status,b.distance_meters,b.duration_seconds,b.created_at,
       (b.status='in_progress' and exists(select 1 from ovr_driver_dispatch.trip_inspections ti where ti.booking_id=b.id and ti.driver_id=v_driver and ti.started_at is not null and ti.before_photos is not null)) as pickup_validated,
       case when b.status<>'completed' and b.cash_booking_fixed then b.payment_method else null end as payment_method,
       case when b.status<>'completed' and b.cash_booking_fixed then b.payment_status else null end as payment_status,
       case when b.status<>'completed' and b.cash_booking_fixed then b.estimated_price_cents else null end as estimated_price_cents,
       case when b.status<>'completed' and b.cash_booking_fixed then b.amount_paid_cents else null end as amount_paid_cents,
       'accepted'::text as state,
       coalesce(i.assignment_source='admin',false) as assigned_by_admin,'myovr'::text as source,
       case when b.status<>'completed' then (select p.avatar_path from public.profiles p join ovr_driver_dispatch.customer_live_portrait_consent c on c.user_id=p.id and c.enabled where p.id=b.user_id and p.account_status='active' and p.avatar_path ~ ('^'||p.id::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|png|webp)$')) else null end as customer_avatar_path
     from ovr_driver_dispatch.responses i
     join public.customer_bookings b on b.id=i.booking_id
     where i.driver_id=v_driver and i.decision='accepted'
       and (b.status in ('pending_validation','under_review','accepted','in_progress')
         or (b.status='completed' and b.id in (
           select c.id from ovr_driver_dispatch.responses ri join public.customer_bookings c on c.id=ri.booking_id
           where ri.driver_id=v_driver and ri.decision='accepted' and c.status='completed'
           order by c.pickup_at desc,c.id limit 50)))
  ) d
 );
end $$;
revoke all on function public.ovr_driver_myovr_assigned_missions() from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_myovr_assigned_missions() to authenticated;

-- Same consent/owner guards. Existing live-offer portrait access unchanged.
CREATE OR REPLACE FUNCTION public.ovr_driver_live_avatar_visible(p_path text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare d uuid:=auth.uid();
begin
 if d is null or not coalesce(public.ovr_driver_secret_unlocked(),false) or not coalesce(ovr_driver_dispatch.driver_eligible(d),false)
   or not exists(select 1 from public.ovr_driver_profiles p where p.user_id=d and p.archived_at is null) then return false;end if;
 return exists(select 1 from jsonb_array_elements(public.ovr_driver_myovr_assigned_missions()) row where row->>'customer_avatar_path'=p_path)
   or exists(select 1 from jsonb_array_elements(public.ovr_driver_myovr_requests()) row where row->>'customer_avatar_path'=p_path);
end $function$;

-- Do not duplicate unresolved courses in history; only actual terminal status.
CREATE OR REPLACE FUNCTION public.ovr_driver_myovr_mission_history(p_limit integer DEFAULT 50, p_offset integer DEFAULT 0, p_scope text DEFAULT 'all'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_driver uuid:=auth.uid();v_result jsonb;
begin
 if v_driver is null or not coalesce(public.ovr_driver_secret_unlocked(),false)
    or not coalesce(ovr_driver_dispatch.driver_eligible(v_driver),false)
    or not exists(select 1 from public.ovr_driver_profiles p where p.user_id=v_driver and p.archived_at is null)
 then raise exception 'Profil chauffeur actif requis' using errcode='42501';end if;
 if p_limit is null or p_limit not between 1 and 100 or p_offset is null or p_offset not between 0 and 10000
 then raise exception 'Pagination invalide' using errcode='22023';end if;
 if p_scope is null or p_scope not in ('all','upcoming','history') then
  raise exception 'Périmètre invalide' using errcode='22023';end if;
 -- Existing indexed responses are the authority for assignment; a decline or
 -- another chauffeur's assignment is never a mission of the current driver.
 with mine as (
  select b.id as booking_id,b.reservation_number,b.pickup_at,b.duration_seconds,
    b.status as booking_status,r.decided_at as assigned_at,
    -- Only the booking-time first name in historical cards, not live contact.
    -- The current/next mission uses its separate scoped contact RPC.
    case when b.status in ('completed','cancelled','refused')
          and char_length(btrim(coalesce(b.customer_first_name,''))) between 1 and 100
          and b.customer_first_name !~ '[[:cntrl:]]'
         then btrim(b.customer_first_name) else null end as first_name,
    coalesce(r.assignment_source='admin',false) as assigned_by_admin,
    'myovr'::text as source,
    case when b.duration_seconds>0 and b.pickup_at is not null and isfinite(b.pickup_at)
         then b.pickup_at + ceil(b.duration_seconds/60.0)*interval '1 minute'
         else null end as estimated_end_at
  from ovr_driver_dispatch.responses r
  join public.customer_bookings b on b.id=r.booking_id
  where r.driver_id=v_driver and r.decision='accepted'
   and (
    p_scope='all'
    or (p_scope='upcoming' and b.status in ('pending_validation','under_review','accepted','in_progress'))
    or (p_scope='history' and b.status in ('completed','cancelled','refused'))
   )
 ), page as (
  select * from mine
  order by case when p_scope='upcoming' then pickup_at end asc nulls last,
           case when p_scope<>'upcoming' then pickup_at end desc nulls last,
           assigned_at desc nulls last,booking_id
  limit p_limit offset p_offset
 )
 select jsonb_build_object('total',(select count(*) from mine),
   'missions',coalesce((select jsonb_agg(to_jsonb(p) order by
      case when p_scope='upcoming' then p.pickup_at end asc nulls last,
      case when p_scope<>'upcoming' then p.pickup_at end desc nulls last,
      p.assigned_at desc nulls last,p.booking_id) from page p),'[]'::jsonb))
 into v_result;
 return v_result;
end $function$;
-- One open mission per chauffeur: same booking/driver row locks used by both assignment RPCs.
-- Existing accepted bookings are not cancelled; any other nonterminal booking blocks a new assignment.
CREATE OR REPLACE FUNCTION ovr_driver_dispatch.driver_schedule_conflict(p_driver_id uuid, p_booking_id uuid, p_pickup timestamptz, p_duration integer)
 RETURNS boolean LANGUAGE sql STABLE SET search_path TO '' AS $function$
 select p_pickup is null or not isfinite(p_pickup) or p_duration is null or p_duration<=0 or exists(
  select 1 from ovr_driver_dispatch.responses r join public.customer_bookings b on b.id=r.booking_id
  where r.driver_id=p_driver_id and r.decision='accepted' and b.id<>p_booking_id
    and b.status in ('pending_validation','under_review','accepted','in_progress')
 );
$function$;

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
  and ovr_driver_dispatch.dispatchable_booking(b.id)
  and not ovr_driver_dispatch.driver_schedule_conflict(p_driver_id,b.id,b.pickup_at,b.duration_seconds)
  and not exists(select 1 from ovr_driver_dispatch.responses r
    where r.booking_id=b.id and (r.decision='accepted' or (r.driver_id=p_driver_id and r.decision='rejected')))
 limit 1;
$function$
;

notify pgrst,'reload schema';
commit;
