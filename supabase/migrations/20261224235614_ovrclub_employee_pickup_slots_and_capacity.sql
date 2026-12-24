begin;
create index if not exists event_bookings_event_pickup_idx
 on ovrclub_invite_private.event_bookings(event_id,pickup_at);

-- A slot is a local half-hour, unambiguous during clock changes, inside the actual event window.
create function ovrclub_invite_private.valid_pickup_half_hour(
 p_date date,p_start time without time zone,p_end time without time zone,p_at timestamptz,p_now timestamptz
) returns boolean language sql stable set search_path='' as $f$
 select coalesce(
  isfinite(p_at)
  and extract(minute from p_at at time zone 'Europe/Paris') in (0,30)
  and extract(second from p_at at time zone 'Europe/Paris')=0
  and ((p_at-interval '1 hour') at time zone 'Europe/Paris') is distinct from (p_at at time zone 'Europe/Paris')
  and ((p_at+interval '1 hour') at time zone 'Europe/Paris') is distinct from (p_at at time zone 'Europe/Paris')
  and p_at>=greatest(p_now,(p_date+p_start) at time zone 'Europe/Paris')
  and p_at<=ovrclub_invite_private.event_deadline(p_date,p_start,p_end),false
 );
$f$;
revoke all on function ovrclub_invite_private.valid_pickup_half_hour(date,time,time,timestamptz,timestamptz)
 from public,anon,authenticated;

create function public.myovr_list_club_event_pickup_slots(p_event_id uuid)
returns table(pickup_local text)
language plpgsql stable security definer set search_path='' as $f$
declare u uuid:=ovrclub_invite_private.customer_uid(); e public.event_requests;
begin
 select r.* into e from public.event_requests r
 join public.businesses b on b.id=r.business_id
 where r.id=p_event_id and r.status in ('submitted','under_review','accepted') and b.status='approved'
   and exists(select 1 from ovrclub_invite_private.memberships m where m.event_id=r.id and m.customer_id=u);
 if not found then raise exception 'Événement inaccessible.' using errcode='42501';end if;
 if e.event_date is null or e.start_time is null then return;end if;
 return query
 select to_char(s.at_time at time zone 'Europe/Paris','YYYY-MM-DD"T"HH24:MI:SS')
 from generate_series(
  date_trunc('hour',e.event_date+e.start_time) at time zone 'Europe/Paris',
  ovrclub_invite_private.event_deadline(e.event_date,e.start_time,e.end_time),
  interval '30 minutes'
 ) as s(at_time)
 where ovrclub_invite_private.valid_pickup_half_hour(e.event_date,e.start_time,e.end_time,s.at_time,now())
 and (coalesce(e.requested_driver_count,0)>=4 or not exists(
   select 1 from ovrclub_invite_private.event_bookings k
   where k.event_id=e.id and k.pickup_at>=s.at_time and k.pickup_at<s.at_time+interval '30 minutes'
 ))
 order by s.at_time;
end;$f$;
revoke all on function public.myovr_list_club_event_pickup_slots(uuid) from public,anon,authenticated;
grant execute on function public.myovr_list_club_event_pickup_slots(uuid) to authenticated;

create function ovrclub_invite_private.enforce_pickup_half_hour_capacity()
returns trigger language plpgsql security definer set search_path='' as $f$
declare e public.event_requests; exclude_booking uuid;
begin
 if tg_op='UPDATE' then
  if new.event_id=old.event_id and new.pickup_at=old.pickup_at then return new; end if;
  exclude_booking:=old.id;
 end if;
 select * into e from public.event_requests where id=new.event_id for share;
 if not found or e.event_date is null or e.start_time is null
 or not ovrclub_invite_private.valid_pickup_half_hour(e.event_date,e.start_time,e.end_time,new.pickup_at,now()) then
  raise exception 'Choisissez un créneau de 30 minutes proposé pour votre événement.' using errcode='22023';
 end if;
 -- All concurrent claims of this event slot acquire the same transaction lock before counting.
 -- The lock includes the event id so unrelated events do not block one another.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('club-pickup:'||new.event_id::text||':'||extract(epoch from new.pickup_at)::text,0));
 if coalesce(e.requested_driver_count,0)<4 and exists(
   select 1 from ovrclub_invite_private.event_bookings k where k.event_id=new.event_id
    and k.pickup_at>=new.pickup_at and k.pickup_at<new.pickup_at+interval '30 minutes'
    and (exclude_booking is null or k.id<>exclude_booking)
 ) then
  raise exception 'CRENEAU_OVR_INDISPONIBLE' using errcode='23P01';
 end if;
 return new;
end;$f$;
revoke all on function ovrclub_invite_private.enforce_pickup_half_hour_capacity() from public,anon,authenticated;
create trigger club_pickup_half_hour_capacity
 before insert or update of event_id,pickup_at on ovrclub_invite_private.event_bookings
 for each row execute function ovrclub_invite_private.enforce_pickup_half_hour_capacity();
commit;
