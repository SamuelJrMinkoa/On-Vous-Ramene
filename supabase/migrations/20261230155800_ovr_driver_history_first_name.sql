begin;
set local lock_timeout='5s';
-- CREATE OR REPLACE retains the current authenticated-only ACL.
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
    case when (b.status in ('completed','cancelled','refused')
               or (b.status<>'in_progress' and b.pickup_at<now()))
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
    or (p_scope='upcoming' and (b.status='in_progress'
       or (b.status in ('pending_validation','under_review','accepted') and b.pickup_at>=now())))
    or (p_scope='history' and (b.status in ('completed','cancelled','refused')
       or (b.status<>'in_progress' and b.pickup_at<now())))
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
notify pgrst,'reload schema';
commit;
