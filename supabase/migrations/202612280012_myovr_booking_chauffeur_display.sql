begin;
create function public.ovr_myovr_booking_chauffeurs(p_owner uuid,p_booking_ids uuid[])
returns table(booking_id uuid,first_name text,portrait_path text)
language sql stable security definer set search_path=''
as $$
 select b.id, btrim(p.first_name), photo.name
 from public.customer_bookings b
 join ovr_driver_dispatch.responses r on r.booking_id=b.id and r.decision='accepted'
 join public.ovr_driver_profiles p on p.user_id=r.driver_id
 join auth.users owner_user on owner_user.id=b.user_id
 join storage.objects photo on photo.bucket_id='ovr-driver-portraits'
  and photo.name=(p.user_id::text||'/portrait.jpg') and photo.owner_id=p.user_id::text
 where p_owner is not null and cardinality(p_booking_ids) between 1 and 50
 and b.user_id=p_owner and b.id=any(p_booking_ids) and b.status in ('accepted','in_progress')
 and owner_user.email_confirmed_at is not null and (owner_user.banned_until is null or owner_user.banned_until<=now())
 and ovr_driver_dispatch.driver_eligible(p.user_id)
 and char_length(btrim(p.first_name)) between 1 and 80;
$$;
revoke all on function public.ovr_myovr_booking_chauffeurs(uuid,uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.ovr_myovr_booking_chauffeurs(uuid,uuid[]) to service_role;
notify pgrst,'reload schema';
commit;
