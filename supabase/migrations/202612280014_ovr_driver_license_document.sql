-- Optional last step for new chauffeur dossiers; private document submission.
-- Existing accounts, bookings and activation rules are unchanged.
begin;
set local lock_timeout = '5s';

alter table public.ovr_followup_requests
  add column purpose text not null default 'general'
  check (purpose in ('general','driver_license_onboarding'));
alter table public.ovr_followup_requests
  add constraint ovr_followup_license_scope
  check (purpose <> 'driver_license_onboarding' or (scope='driver' and require_document and not require_confirmation));
create unique index ovr_followup_single_driver_license
  on public.ovr_followup_requests(target_user_id) where purpose='driver_license_onboarding';

create function public.ovr_driver_license_member_allowed()
returns boolean language sql stable security definer set search_path=''
as $$
  select coalesce(public.ovr_driver_secret_unlocked(),false) and exists (
    select 1 from public.ovr_driver_profiles d join auth.users u on u.id=d.user_id
    where d.user_id=auth.uid() and d.state in ('pending','active') and d.archived_at is null
      and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now())
  );
$$;
revoke all on function public.ovr_driver_license_member_allowed() from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_license_member_allowed() to authenticated;

create policy ovr_followup_license_context_guard on public.ovr_followup_requests
as restrictive for select to authenticated
using (purpose<>'driver_license_onboarding'
  or coalesce(public.is_ovr_admin(),false)
  or (target_user_id=(select auth.uid()) and (select public.ovr_driver_license_member_allowed())));

create or replace function public.ovr_followup_can_upload(p_name text)
returns boolean language sql stable security definer set search_path=''
as $$
  select exists (
    select 1 from public.ovr_followup_requests r
    where r.target_user_id=(select auth.uid()) and r.status='requested' and r.require_document
      and p_name ~ ('^'||r.target_user_id::text||'/'||r.id::text||'/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}[.](pdf|jpg|png|webp)$')
      and public.ovr_followup_member_allowed(r.target_user_id,r.scope,r.business_id)
      and (r.purpose<>'driver_license_onboarding' or public.ovr_driver_license_member_allowed())
      and (select count(*) from storage.objects o
           where o.bucket_id='ovr-followup-documents'
           and o.name like r.target_user_id::text||'/'||r.id::text||'/%')<4
  );
$$;

create function public.ovr_driver_license_require_verified_submission()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
  if old.purpose='driver_license_onboarding' and old.status='requested' and new.status='submitted' and
     (old.target_user_id is distinct from auth.uid() or not public.ovr_driver_license_member_allowed()) then
    raise exception 'Reconnexion chauffeur requise pour envoyer le permis.' using errcode='42501';
  end if;
  return new;
end;
$$;
revoke all on function public.ovr_driver_license_require_verified_submission() from public,anon,authenticated,service_role;
create trigger ovr_followup_driver_license_verified
before update of status on public.ovr_followup_requests
for each row execute function public.ovr_driver_license_require_verified_submission();

create function public.ovr_driver_license_onboarding(p_begin boolean default false)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare
  actor uuid := auth.uid();
  profile public.ovr_driver_profiles%rowtype;
  req public.ovr_followup_requests%rowtype;
begin
  if actor is null or not public.ovr_driver_license_member_allowed() then
    raise exception 'Reconnexion chauffeur requise pour déposer le permis.' using errcode='42501';
  end if;
  select * into profile from public.ovr_driver_profiles where user_id=actor;
  select * into req from public.ovr_followup_requests
    where target_user_id=actor and purpose='driver_license_onboarding';
  if found then
    return jsonb_build_object('state',req.status,'request_id',case when req.status='requested' then req.id end);
  end if;
  if profile.state is distinct from 'pending' or jsonb_typeof(profile.onboarding_preferences->'license_years') is distinct from 'number' then
    return jsonb_build_object('state','unavailable');
  end if;
  if not coalesce(p_begin,false) then
    return jsonb_build_object('state','available');
  end if;

  -- Share-lock the eligible pending profile before opening this optional step.
  perform 1 from public.ovr_driver_profiles where user_id=actor and state='pending' and archived_at is null for share;
  if not found or not public.ovr_driver_license_member_allowed() then
    return jsonb_build_object('state','unavailable');
  end if;
  insert into public.ovr_followup_requests(scope,target_user_id,title,message,require_document,require_confirmation,purpose)
  values ('driver',actor,'Déposer votre permis de conduire',
    'Ajoutez une image lisible ou un PDF de votre permis. Seuls les administrateurs OVR peuvent consulter ou télécharger le document.',
    true,false,'driver_license_onboarding')
  on conflict (target_user_id) where purpose='driver_license_onboarding' do nothing;
  select * into req from public.ovr_followup_requests
    where target_user_id=actor and purpose='driver_license_onboarding';
  return jsonb_build_object('state',req.status,'request_id',case when req.status='requested' then req.id end);
end;
$$;
revoke all on function public.ovr_driver_license_onboarding(boolean) from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_license_onboarding(boolean) to authenticated;

commit;
notify pgrst,'reload schema';
