-- Email second-factor proof, bound to one Supabase Auth session.
-- Additive migration: preserves existing users, businesses, bookings and roles.

create table if not exists public.email_mfa_sessions (
  session_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  code_hash text not null,
  sent_at timestamptz not null default now(),
  expires_at timestamptz not null,
  attempts smallint not null default 0 check (attempts between 0 and 5),
  verified_until timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.email_mfa_sessions enable row level security;
revoke all on public.email_mfa_sessions from anon, authenticated;
grant all on public.email_mfa_sessions to service_role;

create or replace function public.issue_ovr_email_mfa(
  requested_session_id uuid, requested_user_id uuid, requested_code_hash text, requested_expires_at timestamptz
)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.email_mfa_sessions(session_id, user_id, code_hash, sent_at, expires_at, attempts, verified_until, updated_at)
  values (requested_session_id, requested_user_id, requested_code_hash, now(), requested_expires_at, 0, null, now())
  on conflict (session_id) do update set
    code_hash = excluded.code_hash, sent_at = now(), expires_at = excluded.expires_at,
    attempts = 0, verified_until = null, updated_at = now()
  where public.email_mfa_sessions.user_id = excluded.user_id
    and public.email_mfa_sessions.verified_until is null
    and public.email_mfa_sessions.sent_at <= now() - interval '60 seconds';
  return found;
end;
$$;

create or replace function public.verify_ovr_email_mfa(
  requested_session_id uuid, requested_user_id uuid, requested_code_hash text
)
returns text language plpgsql security definer set search_path = ''
as $$
declare challenge public.email_mfa_sessions;
begin
  select * into challenge from public.email_mfa_sessions
  where session_id = requested_session_id and user_id = requested_user_id for update;
  if not found then return 'missing'; end if;
  if challenge.verified_until > now() then return 'verified'; end if;
  if challenge.expires_at <= now() then return 'expired'; end if;
  if challenge.attempts >= 5 then return 'locked'; end if;
  if challenge.code_hash <> requested_code_hash then
    update public.email_mfa_sessions set attempts = attempts + 1, updated_at = now()
    where session_id = requested_session_id;
    return 'invalid';
  end if;
  update public.email_mfa_sessions set code_hash = '', verified_until = now() + interval '12 hours', updated_at = now()
  where session_id = requested_session_id;
  return 'verified';
end;
$$;

revoke all on function public.issue_ovr_email_mfa(uuid, uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.verify_ovr_email_mfa(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.issue_ovr_email_mfa(uuid, uuid, text, timestamptz) to service_role;
grant execute on function public.verify_ovr_email_mfa(uuid, uuid, text) to service_role;

create or replace function public.ovr_email_mfa_satisfied()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.email_mfa_sessions s
    where s.user_id = (select auth.uid())
      and s.session_id::text = (select auth.jwt()->>'session_id')
      and s.verified_until > now()
  );
$$;

revoke all on function public.ovr_email_mfa_satisfied() from public, anon;
grant execute on function public.ovr_email_mfa_satisfied() to authenticated;

create or replace function public.is_ovr_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.ovr_email_mfa_satisfied()
    and exists (
      select 1 from auth.users u
      join public.user_roles r on r.user_id = u.id
      where u.id = (select auth.uid())
        and lower(u.email) = 'contact@onvousramene.fr'
        and u.email_confirmed_at is not null
        and r.role = 'admin'
    );
$$;
revoke all on function public.is_ovr_admin() from public, anon;
grant execute on function public.is_ovr_admin() to authenticated;

create or replace function public.ovr_professional_aal_satisfied()
returns boolean language sql stable security definer
set search_path = ''
as $$
  select case
    when (select auth.uid()) is null then false
    when public.is_ovr_admin() then true
    when exists (
      select 1 from public.user_roles r
      where r.user_id = (select auth.uid()) and r.role = 'professional'
    ) then public.ovr_email_mfa_satisfied()
    else true
  end;
$$;
revoke all on function public.ovr_professional_aal_satisfied() from public, anon;
grant execute on function public.ovr_professional_aal_satisfied() to authenticated;

-- This control is mandatory for every OVR Club account. It cannot be disabled
-- through the client RPC. The verified email proof is checked by the server.
insert into public.professional_security_settings(user_id, mfa_required, updated_at)
select r.user_id, true, now()
from public.user_roles r
where r.role = 'professional'
on conflict (user_id) do update set mfa_required = true, updated_at = now();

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
  if not public.ovr_email_mfa_satisfied() then
    raise exception 'Email verification is required.' using errcode = '42501';
  end if;
  if not enable_mfa then
    raise exception 'OVR Club requires email verification for every account.' using errcode = '42501';
  end if;
  insert into public.professional_security_settings(user_id, mfa_required, updated_at)
  values (uid, true, now())
  on conflict (user_id) do update set mfa_required = true, updated_at = now()
  returning * into saved;
  return saved;
end;
$$;
revoke all on function public.set_ovr_professional_mfa_required(boolean) from public, anon;
grant execute on function public.set_ovr_professional_mfa_required(boolean) to authenticated;
