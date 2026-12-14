-- OVR business accounts, approvals and event/pre-booking requests.
-- Apply once to a clean OVR schema in Supabase SQL Editor.
-- This version avoids object-removal statements and automatic cascades. It intentionally
-- fails rather than replacing an unexpected pre-existing OVR trigger.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete restrict,
  email text not null,
  first_name text not null default '',
  last_name text not null default '',
  phone text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_roles (
  user_id uuid primary key references auth.users(id) on delete restrict,
  role text not null default 'professional' check (role in ('professional', 'admin')),
  created_at timestamptz not null default now()
);

create table if not exists public.businesses (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references public.profiles(id) on delete restrict,
  name text not null check (length(trim(name)) between 2 and 180),
  legal_name text not null default '',
  phone text not null default '',
  address text not null default '',
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'suspended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.event_requests (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete restrict,
  created_by uuid not null references public.profiles(id) on delete restrict,
  request_type text not null check (request_type in ('event', 'prebooking')),
  event_name text not null check (length(trim(event_name)) between 2 and 180),
  event_type text not null check (event_type in ('corporate_party', 'seminar', 'business_event', 'private_party', 'commercial_event', 'other')),
  event_date date not null,
  start_time time not null,
  end_time time,
  venue text not null check (length(trim(venue)) between 2 and 500),
  participant_count integer not null check (participant_count >= 0),
  potential_clients integer not null check (potential_clients >= 0),
  potential_drivers integer not null check (potential_drivers >= 0),
  additional_info text not null default '',
  contact_name text not null check (length(trim(contact_name)) between 2 and 180),
  contact_email text not null,
  contact_phone text not null default '',
  status text not null default 'submitted' check (status in ('submitted', 'under_review', 'accepted', 'declined', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.admin_request_notes (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique references public.event_requests(id) on delete restrict,
  admin_id uuid not null references public.profiles(id) on delete restrict,
  note text not null default '',
  updated_at timestamptz not null default now()
);

create index if not exists event_requests_business_date_idx on public.event_requests (business_id, event_date desc);
create index if not exists event_requests_status_date_idx on public.event_requests (status, event_date);

create or replace function public.is_ovr_admin()
returns boolean language sql stable security definer
set search_path = ''
as $$ select exists (select 1 from public.user_roles r where r.user_id = (select auth.uid()) and r.role = 'admin'); $$;

create or replace function public.owns_business(target_business_id uuid)
returns boolean language sql stable security definer
set search_path = ''
as $$ select exists (select 1 from public.businesses b where b.id = target_business_id and b.owner_id = (select auth.uid())); $$;

create or replace function public.bootstrap_ovr_user()
returns trigger language plpgsql security definer
set search_path = ''
as $$
declare
  metadata jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  display_name text := coalesce(metadata->>'full_name', metadata->>'name', '');
begin
  insert into public.profiles (id, email, first_name, last_name, phone)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(nullif(metadata->>'first_name', ''), split_part(display_name, ' ', 1), ''),
    coalesce(nullif(metadata->>'last_name', ''), nullif(regexp_replace(display_name, '^\S+\s*', ''), display_name), ''),
    coalesce(metadata->>'phone', '')
  ) on conflict (id) do nothing;
  insert into public.user_roles (user_id, role) values (new.id, 'professional') on conflict (user_id) do nothing;
  if length(trim(coalesce(metadata->>'business_name', ''))) >= 2 then
    insert into public.businesses (owner_id, name, legal_name, phone, address, status)
    values (new.id, trim(metadata->>'business_name'), coalesce(metadata->>'business_legal_name', ''), coalesce(metadata->>'business_phone', ''), coalesce(metadata->>'business_address', ''), 'pending')
    on conflict (owner_id) do nothing;
  end if;
  return new;
end;
$$;

do $$
begin
  if exists (
    select 1 from pg_trigger
    where tgrelid = 'auth.users'::regclass
      and tgname = 'on_auth_user_created_ovr'
      and not tgisinternal
      and tgfoid <> 'public.bootstrap_ovr_user()'::regprocedure
  ) then
    raise exception 'An OVR signup trigger with a different function already exists.';
  elsif not exists (
    select 1 from pg_trigger
    where tgrelid = 'auth.users'::regclass
      and tgname = 'on_auth_user_created_ovr'
      and not tgisinternal
  ) then
    execute 'create trigger on_auth_user_created_ovr after insert on auth.users for each row execute function public.bootstrap_ovr_user()';
  end if;
end;
$$;

create or replace function public.sync_ovr_user_email()
returns trigger language plpgsql security definer
set search_path = ''
as $$
begin
  if new.email is distinct from old.email then
    update public.profiles set email = coalesce(new.email, ''), updated_at = now() where id = new.id;
  end if;
  return new;
end;
$$;
do $$
begin
  if exists (
    select 1 from pg_trigger
    where tgrelid = 'auth.users'::regclass
      and tgname = 'on_auth_user_email_changed_ovr'
      and not tgisinternal
      and tgfoid <> 'public.sync_ovr_user_email()'::regprocedure
  ) then
    raise exception 'An OVR email-sync trigger with a different function already exists.';
  elsif not exists (
    select 1 from pg_trigger
    where tgrelid = 'auth.users'::regclass
      and tgname = 'on_auth_user_email_changed_ovr'
      and not tgisinternal
  ) then
    execute 'create trigger on_auth_user_email_changed_ovr after update of email on auth.users for each row execute function public.sync_ovr_user_email()';
  end if;
end;
$$;

create or replace function public.guard_ovr_profile()
returns trigger language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id or new.email is distinct from old.email then
    raise exception 'Profile id and email are managed by Supabase Auth.' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
do $$
begin
  if exists (
    select 1 from pg_trigger
    where tgrelid = 'public.profiles'::regclass
      and tgname = 'guard_ovr_profile_update'
      and not tgisinternal
      and tgfoid <> 'public.guard_ovr_profile()'::regprocedure
  ) then
    raise exception 'An OVR profile trigger with a different function already exists.';
  elsif not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.profiles'::regclass
      and tgname = 'guard_ovr_profile_update'
      and not tgisinternal
  ) then
    execute 'create trigger guard_ovr_profile_update before update on public.profiles for each row execute function public.guard_ovr_profile()';
  end if;
end;
$$;

create or replace function public.update_ovr_business_profile(
  target_business_id uuid, business_name text, business_legal_name text, business_phone text, business_address text
)
returns public.businesses language plpgsql security definer
set search_path = ''
as $$
declare updated public.businesses;
begin
  if not public.owns_business(target_business_id) then
    raise exception 'Business not found or access denied.' using errcode = '42501';
  end if;
  update public.businesses set
    name = trim(business_name), legal_name = coalesce(trim(business_legal_name), ''),
    phone = coalesce(trim(business_phone), ''), address = coalesce(trim(business_address), ''), updated_at = now()
  where id = target_business_id returning * into updated;
  return updated;
end;
$$;

create or replace function public.admin_set_business_status(target_business_id uuid, new_status text)
returns public.businesses language plpgsql security definer
set search_path = ''
as $$
declare updated public.businesses;
begin
  if not public.is_ovr_admin() then raise exception 'Administrator access required.' using errcode = '42501'; end if;
  if new_status not in ('pending', 'approved', 'rejected', 'suspended') then raise exception 'Invalid account status.' using errcode = '22023'; end if;
  update public.businesses set status = new_status, updated_at = now() where id = target_business_id returning * into updated;
  if not found then raise exception 'Business not found.' using errcode = 'P0002'; end if;
  return updated;
end;
$$;

create or replace function public.admin_set_request_status(target_request_id uuid, new_status text, note text default '')
returns public.event_requests language plpgsql security definer
set search_path = ''
as $$
declare updated public.event_requests;
begin
  if not public.is_ovr_admin() then raise exception 'Administrator access required.' using errcode = '42501'; end if;
  if new_status not in ('submitted', 'under_review', 'accepted', 'declined', 'cancelled') then raise exception 'Invalid request status.' using errcode = '22023'; end if;
  update public.event_requests set status = new_status, updated_at = now()
  where id = target_request_id returning * into updated;
  if not found then raise exception 'Request not found.' using errcode = 'P0002'; end if;
  insert into public.admin_request_notes (request_id, admin_id, note, updated_at)
  values (target_request_id, (select auth.uid()), coalesce(note, ''), now())
  on conflict (request_id) do update set admin_id = excluded.admin_id, note = excluded.note, updated_at = excluded.updated_at;
  return updated;
end;
$$;

alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.businesses enable row level security;
alter table public.event_requests enable row level security;
alter table public.admin_request_notes enable row level security;

create policy "profile read self or admin" on public.profiles for select to authenticated
using (id = (select auth.uid()) or (select public.is_ovr_admin()));
create policy "profile update self" on public.profiles for update to authenticated
using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy "role read self or admin" on public.user_roles for select to authenticated
using (user_id = (select auth.uid()) or (select public.is_ovr_admin()));

create policy "business read owner or admin" on public.businesses for select to authenticated
using (owner_id = (select auth.uid()) or (select public.is_ovr_admin()));
create policy "professional creates pending business" on public.businesses for insert to authenticated
with check (owner_id = (select auth.uid()) and status = 'pending' and exists (
  select 1 from public.user_roles r where r.user_id = (select auth.uid()) and r.role = 'professional'
));

create policy "requests read owner or admin" on public.event_requests for select to authenticated
using ((select public.is_ovr_admin()) or (select public.owns_business(business_id)));
create policy "approved business submits request" on public.event_requests for insert to authenticated
with check (
  created_by = (select auth.uid()) and status = 'submitted' and
  (select public.owns_business(business_id)) and exists (
    select 1 from public.businesses b where b.id = business_id and b.status = 'approved'
  )
);

create policy "admin reads private request notes" on public.admin_request_notes for select to authenticated
using ((select public.is_ovr_admin()));

revoke all on public.profiles, public.user_roles, public.businesses, public.event_requests, public.admin_request_notes from anon, authenticated;
grant select on public.profiles, public.user_roles, public.businesses, public.event_requests, public.admin_request_notes to authenticated;
grant update (first_name, last_name, phone) on public.profiles to authenticated;
grant insert (owner_id, name, legal_name, phone, address) on public.businesses to authenticated;
grant insert (business_id, created_by, request_type, event_name, event_type, event_date, start_time, end_time, venue, participant_count, potential_clients, potential_drivers, additional_info, contact_name, contact_email, contact_phone) on public.event_requests to authenticated;

revoke all on function public.is_ovr_admin() from public, anon;
revoke all on function public.owns_business(uuid) from public, anon;
revoke all on function public.update_ovr_business_profile(uuid, text, text, text, text) from public, anon;
revoke all on function public.admin_set_business_status(uuid, text) from public, anon;
revoke all on function public.admin_set_request_status(uuid, text, text) from public, anon;
grant execute on function public.is_ovr_admin() to authenticated;
grant execute on function public.owns_business(uuid) to authenticated;
grant execute on function public.update_ovr_business_profile(uuid, text, text, text, text) to authenticated;
grant execute on function public.admin_set_business_status(uuid, text) to authenticated;
grant execute on function public.admin_set_request_status(uuid, text, text) to authenticated;

-- Keep role assignment restricted to trusted SQL/admin tooling. Clients receive read-only role access.
revoke all on function public.bootstrap_ovr_user() from public, anon, authenticated;
revoke all on function public.sync_ovr_user_email() from public, anon, authenticated;

-- Let a signed-in company workspace receive its own approval changes immediately.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'businesses') then
    execute 'alter publication supabase_realtime add table public.businesses';
  end if;
end;
$$;
