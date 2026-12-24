begin;
create function public.myovr_list_club_event_rides_v2()
returns table(id uuid,event_id uuid,event_name text,pickup_at timestamptz,pickup_label text,destination_city text,state text,validation_state text)
language plpgsql stable security definer set search_path='' as $f$
declare u uuid:=ovrclub_invite_private.customer_uid();
begin
 return query select k.id,k.event_id,e.event_name,k.pickup_at,k.pickup_venue,k.destination_city,
        case when e.status in ('cancelled','declined') then 'cancelled'::text else k.state end,
        case when e.status='accepted' then 'validated'::text
             when e.status in ('cancelled','declined') then 'cancelled'::text
             else 'pending_event'::text end
 from ovrclub_invite_private.event_bookings k
 join public.event_requests e on e.id=k.event_id
 where k.customer_id=u
 order by k.pickup_at desc,k.created_at desc,k.id
 limit 100;
end;$f$;
revoke all on function public.myovr_list_club_event_rides_v2() from public,anon,authenticated;
grant execute on function public.myovr_list_club_event_rides_v2() to authenticated;
commit;
