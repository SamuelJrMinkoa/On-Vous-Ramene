begin;
-- This lookup serves an already authenticated and verified user only. In
-- particular it does not accept an email or reveal ownership to the public.
create function public.ovr_myovr_sign_in_account_kind_self()
returns text
language sql stable security definer
set search_path = ''
as $$
  select case
    when exists (
      select 1 from public.businesses b
      join public.user_roles r on r.user_id = b.owner_id and r.role = 'professional'
      where b.owner_id = u.id
    ) then 'club'
    when exists (select 1 from public.ovr_driver_profiles d where d.user_id = u.id)
      or public.ovr_driver_own_signup_draft_email() is not null then 'driver'
    else null
  end
  from auth.users u
  where u.id = (select auth.uid()) and u.email_confirmed_at is not null;
$$;
revoke all on function public.ovr_myovr_sign_in_account_kind_self() from public, anon, authenticated, service_role;
grant execute on function public.ovr_myovr_sign_in_account_kind_self() to authenticated;
commit;
