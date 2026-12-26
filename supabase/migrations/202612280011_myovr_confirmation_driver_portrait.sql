begin;
-- Internal email worker only. No public URL and no customer or driver contact fields.
create function public.ovr_booking_confirmation_portrait(p_booking_id uuid,p_event_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('first_name',btrim(p.first_name),'portrait_path',o.name)
 from public.customer_bookings b
 join public.customer_booking_status_history h on h.booking_id=b.id and h.id=p_event_id and h.status='accepted'
 join public.customer_booking_email_outbox n on n.booking_id=b.id and n.event_id=h.id and n.event_type='status_changed'
 join ovr_driver_dispatch.responses r on r.booking_id=b.id and r.decision='accepted'
 join public.ovr_driver_profiles p on p.user_id=r.driver_id and p.state='active' and p.photo_status='approved' and p.archived_at is null
 join auth.users u on u.id=p.user_id and u.email_confirmed_at is not null
 join storage.objects o on o.bucket_id='ovr-driver-portraits' and o.owner_id=p.user_id::text and o.name=p.user_id::text||'/portrait.jpg'
 where b.id=p_booking_id and b.status in ('accepted','in_progress')
   and btrim(p.first_name)<>''
   and n.delivery_status in ('pending','failed')
   and o.metadata->>'mimetype'='image/jpeg'
   and case when o.metadata->>'size' ~ '^[0-9]{1,8}$'
            then (o.metadata->>'size')::integer between 1 and 2097152 else false end
   and not exists(select 1 from public.customer_booking_status_history newer
     where newer.booking_id=b.id and newer.created_at>h.created_at
       and newer.status in ('under_review','accepted','refused','cancelled','completed'))
 limit 1;
$$;
revoke all on function public.ovr_booking_confirmation_portrait(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.ovr_booking_confirmation_portrait(uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
