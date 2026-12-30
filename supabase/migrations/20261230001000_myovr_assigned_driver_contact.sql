begin;
-- Only the Edge function (after validating the caller's Supabase user) can invoke this.
-- Existing bulk chauffeur lookup is unchanged and never returns phone or permit years.
create function public.ovr_myovr_assigned_driver_contact(p_owner uuid,p_booking_id uuid)
returns table(booking_id uuid,first_name text,portrait_path text,license_years integer,phone text)
language sql stable security definer set search_path=''
as $$
 select b.id,btrim(p.first_name),photo.name,
  case when jsonb_typeof(p.onboarding_preferences->'license_years')='number'
        and (p.onboarding_preferences->>'license_years') ~ '^(0|[1-9][0-9]?)$'
    then (p.onboarding_preferences->>'license_years')::int end,
  case when v.number ~ '^([+]([1-9][0-9]{7,14})|0[1-9][0-9]{8})$' then v.number end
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
$$;
revoke all on function public.ovr_myovr_assigned_driver_contact(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.ovr_myovr_assigned_driver_contact(uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
