begin;
CREATE OR REPLACE FUNCTION public.ovr_myovr_booking_chauffeurs(p_owner uuid, p_booking_ids uuid[])
 RETURNS TABLE(booking_id uuid, first_name text, portrait_path text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select b.id, btrim(p.first_name), photo.name
 from public.customer_bookings b
 join ovr_driver_dispatch.responses r on r.booking_id=b.id and r.decision='accepted'
 join public.ovr_driver_profiles p on p.user_id=r.driver_id
 join auth.users owner_user on owner_user.id=b.user_id
 join storage.objects photo on photo.bucket_id='ovr-driver-portraits'
  and photo.name=(p.user_id::text||'/portrait.jpg') and photo.owner_id=p.user_id::text
 where p_owner is not null and cardinality(p_booking_ids) between 1 and 50
 and b.user_id=p_owner and b.id=any(p_booking_ids) and b.status in ('accepted','in_progress','completed')
 and owner_user.email_confirmed_at is not null and (owner_user.banned_until is null or owner_user.banned_until<=now())
 and ovr_driver_dispatch.driver_eligible(p.user_id)
 and char_length(btrim(p.first_name)) between 1 and 80;
$function$
;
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
  case when b.status in ('accepted','in_progress') and b.pickup_at is not null and b.duration_seconds>0
         and current_timestamp < b.pickup_at + ceil(b.duration_seconds / 60.0)::int * interval '1 minute'
      then case when v.number ~ '^([+]([1-9][0-9]{7,14})|0[1-9][0-9]{8})$' then v.number
       when v.number ~ '^[67][0-9]{8}$' and p.onboarding_preferences->'address'->>'postal_code' ~ '^[0-9]{5}$' then '0'||v.number end end
 from public.customer_bookings b
 join auth.users owner_user on owner_user.id=b.user_id
 join ovr_driver_dispatch.responses r on r.booking_id=b.id and r.decision='accepted'
 join public.ovr_driver_profiles p on p.user_id=r.driver_id and p.state='active' and p.photo_status='approved' and p.archived_at is null
 join storage.objects photo on photo.bucket_id='ovr-driver-portraits'
  and photo.name=p.user_id::text||'/portrait.jpg' and photo.owner_id=p.user_id::text
 left join public.profiles profile on profile.id=p.user_id
 cross join lateral (select regexp_replace(btrim(profile.phone),'[[:space:]().-]','','g') as number) v
 where b.id=p_booking_id and b.user_id=p_owner and b.status in ('accepted','in_progress','completed')
   and owner_user.email_confirmed_at is not null and (owner_user.banned_until is null or owner_user.banned_until<=now())
   and ovr_driver_dispatch.driver_eligible(p.user_id)
   and char_length(btrim(p.first_name)) between 1 and 80;
$function$
;
revoke all on function public.ovr_myovr_booking_chauffeurs(uuid,uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.ovr_myovr_booking_chauffeurs(uuid,uuid[]) to service_role;
revoke all on function public.ovr_myovr_assigned_driver_contact(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.ovr_myovr_assigned_driver_contact(uuid,uuid) to service_role;
commit;