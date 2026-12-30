begin;
set local lock_timeout='5s';

-- Restricted chauffeur-to-customer contact, independent of the public offers
-- and historical mission list. Existing OVR account/booking ownership checks
-- are the authority; an offline chauffeur keeps access to his assigned trip.
create function public.ovr_driver_myovr_customer_contact(p_booking_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare d uuid:=auth.uid();v_result jsonb;
begin
 if d is null or not coalesce(public.ovr_driver_secret_unlocked(),false)
    or not coalesce(ovr_driver_dispatch.driver_eligible(d),false)
    or not exists(select 1 from public.ovr_driver_profiles p where p.user_id=d and p.archived_at is null)
 then raise exception 'Profil chauffeur actif requis' using errcode='42501';end if;
 -- A valid profile phone is current account contact; never fall back to a
 -- previous booking snapshot after a customer changes/removes their number.
 -- No SMS-verification status exists on the customer profile, so this is a
 -- syntactically valid callable number, not a claim of verified ownership.
 select jsonb_build_object('status','available',
  'first_name',case
   when char_length(btrim(coalesce(b.customer_first_name,''))) between 1 and 100 and b.customer_first_name !~ '[[:cntrl:]]' then btrim(b.customer_first_name)
   when char_length(btrim(coalesce(p.first_name,''))) between 1 and 100 and p.first_name !~ '[[:cntrl:]]' then btrim(p.first_name)
   else null end,
  'phone',case
   when btrim(coalesce(p.phone,'')) !~ '^[+0-9 .()/-]{8,32}$' then null
   when t.number ~ '^0[1-9][0-9]{8}$' then '+33'||substr(t.number,2)
   when t.number ~ '^\+330[1-9][0-9]{8}$' then '+33'||substr(t.number,5)
   when t.number ~ '^00330[1-9][0-9]{8}$' then '+33'||substr(t.number,6)
   when t.number ~ '^\+[1-9][0-9]{7,14}$' then t.number
   when t.number ~ '^00[1-9][0-9]{7,14}$' then '+'||substr(t.number,3)
   else null end,
  'expires_at',b.pickup_at+ceil(b.duration_seconds/60.0)*interval '1 minute')
 into v_result
 from public.customer_bookings b
 join ovr_driver_dispatch.responses r on r.booking_id=b.id and r.driver_id=d and r.decision='accepted'
 join public.profiles p on p.id=b.user_id and p.account_status='active'
 cross join lateral (select regexp_replace(btrim(coalesce(p.phone,'')),'[[:space:]()./-]','','g') as number) t
 where b.id=p_booking_id and b.user_id<>d
  and b.status in ('accepted','in_progress')
  and b.terms_accepted_at is not null and b.privacy_accepted_at is not null
  and b.pickup_at is not null and isfinite(b.pickup_at) and b.duration_seconds>0
  and b.pickup_at+ceil(b.duration_seconds/60.0)*interval '1 minute'>clock_timestamp()
  and exists(select 1 from public.user_roles u where u.user_id=b.user_id and u.role='customer');
 -- Missing and foreign IDs intentionally share one response; no caller can
 -- infer whether another booking exists, nor obtain its contact details.
 return coalesce(v_result,jsonb_build_object('status','unavailable'));
end $$;
revoke all on function public.ovr_driver_myovr_customer_contact(uuid) from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_myovr_customer_contact(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
