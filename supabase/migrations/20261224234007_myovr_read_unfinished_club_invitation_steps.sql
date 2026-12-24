begin;
create function public.myovr_unfinished_club_event_invitations()
returns table(event_id uuid,event_name text,event_date date,start_time time without time zone,venue text,needs_trip boolean)
language plpgsql stable security definer set search_path='' as $f$
declare u uuid:=ovrclub_invite_private.customer_uid();
begin
 return query select e.id,e.event_name,e.event_date,e.start_time,e.venue,m.attends is true
 from ovrclub_invite_private.memberships m
 join public.event_requests e on e.id=m.event_id
 join public.businesses b on b.id=e.business_id
 where m.customer_id=u and m.attends is distinct from false
 and e.status in ('submitted','under_review','accepted') and b.status='approved'
 and ovrclub_invite_private.event_deadline(e.event_date,e.start_time,e.end_time)>now()
 and exists(select 1 from ovrclub_invite_private.event_invitations i where i.event_id=e.id and i.revoked_at is null and i.expires_at>now())
 and not exists(select 1 from ovrclub_invite_private.event_bookings k where k.event_id=e.id and k.customer_id=u)
 order by e.event_date,e.start_time,e.id limit 20;
end;$f$;
revoke all on function public.myovr_unfinished_club_event_invitations() from public,anon,authenticated;
grant execute on function public.myovr_unfinished_club_event_invitations() to authenticated;
commit;
