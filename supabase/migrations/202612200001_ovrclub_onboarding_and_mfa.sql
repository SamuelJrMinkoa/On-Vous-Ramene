-- OVR Club professional onboarding and optional TOTP MFA enforcement.
-- Additive migration: existing accounts without an onboarding row are not gated.

create table if not exists public.professional_onboarding (
  user_id uuid primary key references auth.users(id) on delete cascade,
  business_id uuid references public.businesses(id) on delete set null,
  questionnaire_version text not null default '2026-12-v1',
  current_step integer not null default 0 check (current_step between 0 and 17),
  answers jsonb not null default '{}'::jsonb check (jsonb_typeof(answers) = 'object'),
  company_info_confirmed boolean not null default false,
  status text not null default 'in_progress' check (status in ('in_progress','completed')),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint professional_onboarding_completion_check check (
    (status = 'in_progress' and completed_at is null) or
    (status = 'completed' and completed_at is not null)
  )
);

create index if not exists professional_onboarding_status_updated_idx
  on public.professional_onboarding(status, updated_at desc);

create table if not exists public.professional_security_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  mfa_required boolean not null default false,
  updated_at timestamptz not null default now()
);

create or replace function public.create_ovr_professional_onboarding()
returns trigger language plpgsql security definer
set search_path = ''
as $$
begin
  if new.raw_user_meta_data->>'account_type' = 'professional' then
    insert into public.professional_onboarding(user_id)
    values (new.id)
    on conflict (user_id) do nothing;
  end if;
  return new;
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'auth.users'::regclass
      and tgname = 'on_auth_professional_onboarding_created'
      and not tgisinternal
  ) then
    execute 'create trigger on_auth_professional_onboarding_created after insert on auth.users for each row execute function public.create_ovr_professional_onboarding()';
  end if;
end;
$$;

create or replace function public.ovr_professional_aal_satisfied()
returns boolean language sql stable security definer
set search_path = ''
as $$
  select case
    when (select auth.uid()) is null then false
    when public.is_ovr_admin() then true
    when not exists (
      select 1 from public.user_roles r
      where r.user_id = (select auth.uid()) and r.role = 'professional'
    ) then true
    when not coalesce((
      select s.mfa_required from public.professional_security_settings s
      where s.user_id = (select auth.uid())
    ), false) then true
    else coalesce((select auth.jwt()->>'aal'), '') = 'aal2'
  end;
$$;

create or replace function public.save_ovr_professional_onboarding(
  requested_step integer,
  requested_answers jsonb,
  business_details_confirmed boolean,
  finish_onboarding boolean default false
)
returns public.professional_onboarding
language plpgsql security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  saved public.professional_onboarding;
  attached_business uuid;
begin
  if uid is null or not exists (
    select 1 from public.user_roles r where r.user_id = uid and r.role = 'professional'
  ) then
    raise exception 'Professional account required.' using errcode = '42501';
  end if;
  if not public.ovr_professional_aal_satisfied() then
    raise exception 'AAL2 verification is required to save professional onboarding data.' using errcode = '42501';
  end if;
  if requested_step < 0 or requested_step > 17 then
    raise exception 'Invalid onboarding step.' using errcode = '22023';
  end if;
  if requested_answers is null or jsonb_typeof(requested_answers) <> 'object' or pg_column_size(requested_answers) > 16000 then
    raise exception 'Invalid onboarding answers.' using errcode = '22023';
  end if;
  select b.id into attached_business from public.businesses b where b.owner_id = uid;
  if finish_onboarding and not business_details_confirmed then
    raise exception 'Professional information must be confirmed before completion.' using errcode = '22023';
  end if;
  if finish_onboarding and not (
    requested_answers ? 'sector' and requested_answers ? 'workforce' and
    requested_answers ? 'monthly_events' and requested_answers ? 'event_types' and
    requested_answers ? 'services' and requested_answers ? 'event_attendance' and
    requested_answers ? 'service_areas' and requested_answers ? 'usage_frequency' and
    requested_answers ? 'current_provider' and requested_answers ? 'use_cases' and
    requested_answers ? 'monthly_budget' and requested_answers ? 'start_timing' and
    requested_answers ? 'advisor_contact'
  ) then
    raise exception 'Required onboarding answers are missing.' using errcode = '22023';
  end if;

  insert into public.professional_onboarding as existing
    (user_id, business_id, current_step, answers, company_info_confirmed, status, completed_at, updated_at)
  values
    (uid, attached_business, requested_step, requested_answers, business_details_confirmed,
     case when finish_onboarding then 'completed' else 'in_progress' end,
     case when finish_onboarding then now() else null end, now())
  on conflict (user_id) do update set
    business_id = coalesce(excluded.business_id, existing.business_id),
    current_step = case when existing.status = 'completed' then existing.current_step else excluded.current_step end,
    answers = case when existing.status = 'completed' then existing.answers else excluded.answers end,
    company_info_confirmed = case when existing.status = 'completed' then existing.company_info_confirmed else excluded.company_info_confirmed end,
    status = case when existing.status = 'completed' then existing.status else excluded.status end,
    completed_at = case when existing.status = 'completed' then existing.completed_at else excluded.completed_at end,
    updated_at = now()
  returning * into saved;
  return saved;
end;
$$;

create or replace function public.set_ovr_professional_mfa_required(enable_mfa boolean)
returns public.professional_security_settings
language plpgsql security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  saved public.professional_security_settings;
begin
  if uid is null or not exists (
    select 1 from public.user_roles r where r.user_id = uid and r.role = 'professional'
  ) then
    raise exception 'Professional account required.' using errcode = '42501';
  end if;
  if coalesce((select auth.jwt()->>'aal'), '') <> 'aal2' then
    raise exception 'AAL2 verification is required to change this security setting.' using errcode = '42501';
  end if;
  if enable_mfa and not exists (
    select 1 from auth.mfa_factors f
    where f.user_id = uid and f.factor_type = 'totp' and f.status = 'verified'
  ) then
    raise exception 'A verified TOTP factor is required to enable professional MFA.' using errcode = '42501';
  end if;
  insert into public.professional_security_settings(user_id, mfa_required, updated_at)
  values (uid, enable_mfa, now())
  on conflict (user_id) do update set mfa_required = excluded.mfa_required, updated_at = now()
  returning * into saved;
  return saved;
end;
$$;

-- The existing company update RPC is SECURITY DEFINER and therefore bypasses
-- table RLS. Apply the same MFA gate inside it for accounts that enabled MFA.
create or replace function public.upsert_ovr_business_profile(
  business_name text,
  business_legal_name text,
  business_phone text,
  business_address text,
  business_siret text
)
returns public.businesses
language plpgsql security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  result public.businesses;
begin
  if uid is null or not exists (
    select 1 from public.user_roles r where r.user_id = uid and r.role = 'professional'
  ) then
    raise exception 'Professional account required.' using errcode = '42501';
  end if;
  if not public.ovr_professional_aal_satisfied() then
    raise exception 'AAL2 verification is required to update professional information.' using errcode = '42501';
  end if;
  if length(trim(business_name)) < 2 or length(regexp_replace(coalesce(business_siret, ''), '[^0-9]', '', 'g')) <> 14 then
    raise exception 'Company name and 14 digit SIRET are required.' using errcode = '22023';
  end if;
  insert into public.businesses(owner_id, name, legal_name, phone, address, siret, status)
  values(uid, trim(business_name), coalesce(trim(business_legal_name), ''), coalesce(trim(business_phone), ''), coalesce(trim(business_address), ''), regexp_replace(business_siret, '[^0-9]', '', 'g'), 'pending')
  on conflict(owner_id) do update set
    name = excluded.name,
    legal_name = excluded.legal_name,
    phone = excluded.phone,
    address = excluded.address,
    siret = excluded.siret,
    status = case when public.businesses.siret = excluded.siret then public.businesses.status else 'pending' end,
    updated_at = now()
  returning * into result;
  return result;
end;
$$;

alter table public.professional_onboarding enable row level security;
alter table public.professional_security_settings enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='professional_onboarding' and policyname='professional onboarding self or admin read') then
    execute $policy$create policy "professional onboarding self or admin read" on public.professional_onboarding
      for select to authenticated using (user_id = (select auth.uid()) or (select public.is_ovr_admin()))$policy$;
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='professional_onboarding' and policyname='professional onboarding self update') then
    execute $policy$create policy "professional onboarding self update" on public.professional_onboarding
      for update to authenticated using (
        user_id = (select auth.uid()) and exists(select 1 from public.user_roles r where r.user_id=(select auth.uid()) and r.role='professional')
      ) with check (
        user_id = (select auth.uid()) and exists(select 1 from public.user_roles r where r.user_id=(select auth.uid()) and r.role='professional')
      )$policy$;
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='professional_security_settings' and policyname='professional security self or admin read') then
    execute $policy$create policy "professional security self or admin read" on public.professional_security_settings
      for select to authenticated using (user_id = (select auth.uid()) or (select public.is_ovr_admin()))$policy$;
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='businesses' and policyname='professional MFA assurance required') then
    execute $policy$create policy "professional MFA assurance required" on public.businesses as restrictive
      for all to authenticated using ((select public.ovr_professional_aal_satisfied()))
      with check ((select public.ovr_professional_aal_satisfied()))$policy$;
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='event_requests' and policyname='professional MFA assurance required') then
    execute $policy$create policy "professional MFA assurance required" on public.event_requests as restrictive
      for all to authenticated using ((select public.ovr_professional_aal_satisfied()))
      with check ((select public.ovr_professional_aal_satisfied()))$policy$;
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='professional_onboarding' and policyname='professional onboarding MFA assurance required') then
    execute $policy$create policy "professional onboarding MFA assurance required" on public.professional_onboarding as restrictive
      for all to authenticated using ((select public.ovr_professional_aal_satisfied()))
      with check ((select public.ovr_professional_aal_satisfied()))$policy$;
  end if;
end;
$$;

revoke all on public.professional_onboarding, public.professional_security_settings from anon, authenticated;
grant select on public.professional_onboarding, public.professional_security_settings to authenticated;

revoke all on function public.create_ovr_professional_onboarding() from public, anon, authenticated;
revoke all on function public.ovr_professional_aal_satisfied() from public, anon;
revoke all on function public.save_ovr_professional_onboarding(integer, jsonb, boolean, boolean) from public, anon;
revoke all on function public.set_ovr_professional_mfa_required(boolean) from public, anon;
revoke all on function public.upsert_ovr_business_profile(text, text, text, text, text) from public, anon;
grant execute on function public.ovr_professional_aal_satisfied() to authenticated;
grant execute on function public.save_ovr_professional_onboarding(integer, jsonb, boolean, boolean) to authenticated;
grant execute on function public.set_ovr_professional_mfa_required(boolean) to authenticated;
grant execute on function public.upsert_ovr_business_profile(text, text, text, text, text) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname='supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='professional_onboarding') then
      execute 'alter publication supabase_realtime add table public.professional_onboarding';
    end if;
    if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='professional_security_settings') then
      execute 'alter publication supabase_realtime add table public.professional_security_settings';
    end if;
  end if;
end;
$$;
