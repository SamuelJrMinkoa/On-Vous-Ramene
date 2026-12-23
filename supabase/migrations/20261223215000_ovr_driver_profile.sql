-- Draft: apply only after staging checks and production approval.
begin;
create table public.ovr_driver_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  first_name text not null check (char_length(btrim(first_name)) between 1 and 80),
  state text not null default 'pending' check (state in ('pending','active','suspended')),
  created_at timestamptz not null default now()
);
alter table public.ovr_driver_profiles enable row level security;
revoke all on public.ovr_driver_profiles from public, anon, authenticated;
grant select,insert,update,delete on public.ovr_driver_profiles to service_role;
create function public.ovr_driver_profile_self() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('state', d.state)
  from public.ovr_driver_profiles d
  where d.user_id = auth.uid();
$$;
revoke all on function public.ovr_driver_profile_self() from public, anon;
grant execute on function public.ovr_driver_profile_self() to authenticated;
commit;