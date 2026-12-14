-- My OVR customer workspace: private profile fields, preferences, vehicles,
-- favorite addresses and private avatar storage. Additive only; existing rows
-- and roles are preserved.
begin;

alter table public.profiles
  add column if not exists home_address text not null default '',
  add column if not exists work_address text not null default '',
  add column if not exists additional_info text not null default '',
  add column if not exists avatar_path text;

create table if not exists public.customer_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  appearance_theme text not null default 'normal' check (appearance_theme in ('normal','white','black')),
  onboarding_answers jsonb not null default '{}'::jsonb check (jsonb_typeof(onboarding_answers) = 'object'),
  onboarding_prompted_at timestamptz,
  onboarding_completed_at timestamptz,
  notification_preferences jsonb not null default '{"account_updates":true,"ovr_news":false}'::jsonb check (jsonb_typeof(notification_preferences) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.customer_vehicles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null check (length(trim(label)) between 1 and 60),
  make text not null default '',
  model text not null default '',
  registration text not null default '',
  color text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists customer_vehicles_user_created_idx on public.customer_vehicles(user_id, created_at desc);

create table if not exists public.customer_favorite_addresses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null check (length(trim(label)) between 1 and 60),
  category text not null default 'other' check (category in ('home','work','other')),
  address text not null check (length(trim(address)) between 3 and 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists customer_favorite_addresses_user_created_idx on public.customer_favorite_addresses(user_id, created_at desc);

alter table public.customer_preferences enable row level security;
alter table public.customer_vehicles enable row level security;
alter table public.customer_favorite_addresses enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='customer_preferences' and policyname='customer_preferences_select_self') then
    execute 'create policy customer_preferences_select_self on public.customer_preferences for select to authenticated using (user_id = (select auth.uid()))';
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='customer_preferences' and policyname='customer_preferences_insert_self') then
    execute 'create policy customer_preferences_insert_self on public.customer_preferences for insert to authenticated with check (user_id = (select auth.uid()) and exists(select 1 from public.user_roles where user_id=(select auth.uid()) and role=''customer''))';
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='customer_preferences' and policyname='customer_preferences_update_self') then
    execute 'create policy customer_preferences_update_self on public.customer_preferences for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and exists(select 1 from public.user_roles where user_id=(select auth.uid()) and role=''customer''))';
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='customer_preferences' and policyname='customer_preferences_delete_self') then
    execute 'create policy customer_preferences_delete_self on public.customer_preferences for delete to authenticated using (user_id = (select auth.uid()) and exists(select 1 from public.user_roles where user_id=(select auth.uid()) and role=''customer''))';
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='customer_vehicles' and policyname='customer_vehicles_select_self') then
    execute 'create policy customer_vehicles_select_self on public.customer_vehicles for select to authenticated using (user_id = (select auth.uid()))';
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='customer_vehicles' and policyname='customer_vehicles_insert_self') then
    execute 'create policy customer_vehicles_insert_self on public.customer_vehicles for insert to authenticated with check (user_id = (select auth.uid()) and exists(select 1 from public.user_roles where user_id=(select auth.uid()) and role=''customer''))';
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='customer_vehicles' and policyname='customer_vehicles_update_self') then
    execute 'create policy customer_vehicles_update_self on public.customer_vehicles for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and exists(select 1 from public.user_roles where user_id=(select auth.uid()) and role=''customer''))';
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='customer_vehicles' and policyname='customer_vehicles_delete_self') then
    execute 'create policy customer_vehicles_delete_self on public.customer_vehicles for delete to authenticated using (user_id = (select auth.uid()) and exists(select 1 from public.user_roles where user_id=(select auth.uid()) and role=''customer''))';
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='customer_favorite_addresses' and policyname='customer_favorite_addresses_select_self') then
    execute 'create policy customer_favorite_addresses_select_self on public.customer_favorite_addresses for select to authenticated using (user_id = (select auth.uid()))';
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='customer_favorite_addresses' and policyname='customer_favorite_addresses_insert_self') then
    execute 'create policy customer_favorite_addresses_insert_self on public.customer_favorite_addresses for insert to authenticated with check (user_id = (select auth.uid()) and exists(select 1 from public.user_roles where user_id=(select auth.uid()) and role=''customer''))';
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='customer_favorite_addresses' and policyname='customer_favorite_addresses_update_self') then
    execute 'create policy customer_favorite_addresses_update_self on public.customer_favorite_addresses for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and exists(select 1 from public.user_roles where user_id=(select auth.uid()) and role=''customer''))';
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='customer_favorite_addresses' and policyname='customer_favorite_addresses_delete_self') then
    execute 'create policy customer_favorite_addresses_delete_self on public.customer_favorite_addresses for delete to authenticated using (user_id = (select auth.uid()) and exists(select 1 from public.user_roles where user_id=(select auth.uid()) and role=''customer''))';
  end if;
end $$;

grant select on public.customer_preferences, public.customer_vehicles, public.customer_favorite_addresses to authenticated;
grant insert, update, delete on public.customer_preferences, public.customer_vehicles, public.customer_favorite_addresses to authenticated;
grant update (home_address, work_address, additional_info, avatar_path) on public.profiles to authenticated;

-- A private bucket keeps profile photos out of public URLs. Each account owns
-- exactly its own top-level folder: <auth.uid()>/<random-file-name>.
do $$ begin
  if exists (select 1 from storage.buckets where id='my-ovr-avatars' and public=true) then
    raise exception 'The my-ovr-avatars bucket already exists as public; review it before applying this migration.';
  end if;
  insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
    values ('my-ovr-avatars', 'my-ovr-avatars', false, 3145728, array['image/jpeg','image/png','image/webp'])
    on conflict (id) do nothing;
end $$;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='my_ovr_avatar_select_self') then
    execute 'create policy my_ovr_avatar_select_self on storage.objects for select to authenticated using (bucket_id=''my-ovr-avatars'' and (storage.foldername(name))[1]=(select auth.uid())::text)';
  end if;
  if not exists (select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='my_ovr_avatar_insert_self') then
    execute 'create policy my_ovr_avatar_insert_self on storage.objects for insert to authenticated with check (bucket_id=''my-ovr-avatars'' and (storage.foldername(name))[1]=(select auth.uid())::text)';
  end if;
  if not exists (select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='my_ovr_avatar_update_self') then
    execute 'create policy my_ovr_avatar_update_self on storage.objects for update to authenticated using (bucket_id=''my-ovr-avatars'' and (storage.foldername(name))[1]=(select auth.uid())::text) with check (bucket_id=''my-ovr-avatars'' and (storage.foldername(name))[1]=(select auth.uid())::text)';
  end if;
  if not exists (select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='my_ovr_avatar_delete_self') then
    execute 'create policy my_ovr_avatar_delete_self on storage.objects for delete to authenticated using (bucket_id=''my-ovr-avatars'' and (storage.foldername(name))[1]=(select auth.uid())::text)';
  end if;
end $$;

-- Server-only, atomic account deletion. The Edge Function must first validate
-- the caller's access token; the browser can never invoke this with anon/auth.
create or replace function public.delete_ovr_customer_account(target_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Server authorization required.' using errcode='42501';
  end if;
  if not exists (select 1 from public.user_roles where user_id=target_user_id and role='customer') then
    raise exception 'My OVR customer account not found.' using errcode='P0002';
  end if;
  if exists (select 1 from public.businesses where owner_id=target_user_id)
     or exists (select 1 from public.event_requests where created_by=target_user_id)
     or exists (select 1 from public.admin_request_notes where admin_id=target_user_id)
     or exists (select 1 from public.admin_permissions where granted_by=target_user_id) then
    raise exception 'This account has linked professional or administrative records; contact OVR for a reviewed deletion.' using errcode='23503';
  end if;

  delete from public.customer_favorite_addresses where user_id=target_user_id;
  delete from public.customer_vehicles where user_id=target_user_id;
  delete from public.customer_preferences where user_id=target_user_id;
  delete from public.web_push_subscriptions where user_id=target_user_id;
  delete from public.account_consents where user_id=target_user_id;
  delete from public.admin_notifications where user_id=target_user_id;
  delete from public.user_roles where user_id=target_user_id;
  delete from public.profiles where id=target_user_id;
  delete from auth.users where id=target_user_id;
  if not found then raise exception 'Authentication account was not deleted.' using errcode='P0002'; end if;
end $$;
revoke all on function public.delete_ovr_customer_account(uuid) from public, anon, authenticated;
grant execute on function public.delete_ovr_customer_account(uuid) to service_role;

commit;
