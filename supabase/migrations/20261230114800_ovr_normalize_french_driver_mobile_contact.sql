begin;
CREATE OR REPLACE FUNCTION public.ovr_myovr_assigned_driver_contact(p_owner uuid, p_booking_id uuid)
 RETURNS TABLE(booking_id uuid, first_name text, portrait_path text, license_years integer, phone text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select b.id,btrim(p.first_name),photo.name,
  case when jsonb_typeof(p.onboarding_preferences->'license_years')='number'
        and (p.onboarding_preferences->>'license_years') ~ '^(0|[1-9][0-9]?)$'
    then (p.onboarding_preferences->>'license_years')::int end,
  case when v.number ~ '^([+]([1-9][0-9]{7,14})|0[1-9][0-9]{8})$' then v.number
       when v.number ~ '^[67][0-9]{8}$' and p.onboarding_preferences->'address'->>'postal_code' ~ '^[0-9]{5}$' then '0'||v.number end
 from public.customer_bookings b
 join auth.users owner_user on owner_user.id=b.user_id
 join ovr_driver_dispatch.responses r on r.booking_id=b.id and r.decision='accepted'
 join public.ovr_driver_profiles p on p.user_id=r.driver_id and p.state='active' and p.photo_status='approved' and p.archived_at is null
 join storage.objects photo on photo.bucket_id='ovr-driver-portraits'
  and photo.name=p.user_id::text||'/portrait.jpg' and photo.owner_id=p.user_id::text
 left join public.profiles profile on profile.id=p.user_id
 cross join lateral (select regexp_replace(btrim(profile.phone),'[[:space:]().-]','','g') as number) v
 where b.id=p_booking_id and b.user_id=p_owner and b.status='accepted'
   and owner_user.email_confirmed_at is not null and (owner_user.banned_until is null or owner_user.banned_until<=now())
   and ovr_driver_dispatch.driver_eligible(p.user_id)
   and char_length(btrim(p.first_name)) between 1 and 80;
$function$
;
CREATE OR REPLACE FUNCTION public.ovr_booking_confirmation_portrait(p_booking_id uuid, p_event_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select jsonb_build_object('first_name',btrim(p.first_name),'portrait_path',o.name, 'license_years', case when jsonb_typeof(p.onboarding_preferences->'license_years')='number' and coalesce(p.onboarding_preferences->>'license_years','') ~ '^(0|[1-9][0-9]?)$' then (p.onboarding_preferences->>'license_years')::integer else null end, 'driver_phone', case when regexp_replace(btrim(contact.phone),'[[:space:]().-]','','g') ~ '^[67][0-9]{8}$' and p.onboarding_preferences->'address'->>'postal_code' ~ '^[0-9]{5}$' then '0'||regexp_replace(btrim(contact.phone),'[[:space:]().-]','','g') when btrim(coalesce(contact.phone,'')) ~ '^[+0-9 .()/-]{8,22}$' and length(regexp_replace(contact.phone,'[^0-9]','','g')) between 8 and 15 then btrim(contact.phone) else null end)
 from public.customer_bookings b
 join public.customer_booking_status_history h on h.booking_id=b.id and h.id=p_event_id and h.status='accepted'
 join public.customer_booking_email_outbox n on n.booking_id=b.id and n.event_id=h.id and n.event_type='status_changed'
 join ovr_driver_dispatch.responses r on r.booking_id=b.id and r.decision='accepted'
 join public.ovr_driver_profiles p on p.user_id=r.driver_id and p.state='active' and p.photo_status='approved' and p.archived_at is null
 join auth.users u on u.id=p.user_id and u.email_confirmed_at is not null
 left join public.profiles contact on contact.id=p.user_id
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
$function$
;
revoke all on function public.ovr_myovr_assigned_driver_contact(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.ovr_myovr_assigned_driver_contact(uuid,uuid) to service_role;
revoke all on function public.ovr_booking_confirmation_portrait(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.ovr_booking_confirmation_portrait(uuid,uuid) to service_role;
commit;