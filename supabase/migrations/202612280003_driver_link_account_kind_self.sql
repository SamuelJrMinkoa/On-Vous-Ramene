begin;
-- This route has no email argument or unauthenticated lookup. It only describes the current verified session.
create function public.ovr_driver_link_account_kind_self()
returns text language sql stable security definer set search_path='' as $$
  select case when exists(
    select 1 from public.user_roles r join auth.users u on u.id=r.user_id join public.profiles p on p.id=r.user_id
      where u.id=(select auth.uid()) and u.email_confirmed_at is not null and r.role='customer' and p.account_status='active'
  ) then 'personal'
  when exists(
    select 1 from public.user_roles r join auth.users u on u.id=r.user_id join public.profiles p on p.id=r.user_id
      where u.id=(select auth.uid()) and u.email_confirmed_at is not null and r.role='professional' and p.account_status='active'
  ) and coalesce(public.ovr_professional_aal_satisfied(),false) then 'professional'
  else null end;
$$;
revoke all on function public.ovr_driver_link_account_kind_self() from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_link_account_kind_self() to authenticated;
commit;
notify pgrst,'reload schema';
