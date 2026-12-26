begin;
-- Read-only projection of the verified driver's own application, never the secrets
-- that protect it or the document path of a private upload.
create function public.ovr_driver_dossier_self()
returns jsonb language sql stable security definer set search_path=''
as $$
  select jsonb_build_object(
    'first_name',d.first_name,'last_name',d.last_name,'photo_status',d.photo_status,
    'address',jsonb_build_object(
      'street',d.onboarding_preferences->'address'->'street',
      'postal_code',d.onboarding_preferences->'address'->'postal_code',
      'city',d.onboarding_preferences->'address'->'city'),
    'license_years',d.onboarding_preferences->'license_years',
    'missions',d.onboarding_preferences->'missions','days',d.onboarding_preferences->'days',
    'periods',d.onboarding_preferences->'periods','on_call',d.onboarding_preferences->'on_call',
    'area',d.onboarding_preferences->'area','mobility_interest',d.onboarding_preferences->'mobility_interest',
    'permit_received',exists(
      select 1 from public.ovr_followup_requests r where r.target_user_id=d.user_id and r.scope='driver'
        and r.purpose='driver_license_onboarding' and r.status='submitted' and r.document_path is not null
    ),
    'portrait_available',exists(
      select 1 from storage.objects o where o.bucket_id='ovr-driver-portraits'
        and o.name=d.user_id::text||'/portrait.jpg' and o.owner_id=d.user_id::text
    )
  )
  from public.ovr_driver_profiles d
  where d.user_id=auth.uid() and public.ovr_driver_license_member_allowed();
$$;
revoke all on function public.ovr_driver_dossier_self() from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_dossier_self() to authenticated;
commit;
notify pgrst,'reload schema';
