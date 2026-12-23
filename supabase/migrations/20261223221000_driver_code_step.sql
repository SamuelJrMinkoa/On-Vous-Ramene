begin;
create function public.ovr_driver_code_check(p_code text) returns boolean
language sql stable security definer set search_path = '' as $$
 select case when p_code ~ '^[0-9A-Fa-f]{32}$' then exists (
 select 1 from public.ovr_driver_invitations i where
 i.digest = extensions.digest(lower(p_code),'sha256') and i.claimed_at is null and i.expires_at > now()
 ) else false end;
$$;
revoke all on function public.ovr_driver_code_check(text) from public,anon,authenticated;
grant execute on function public.ovr_driver_code_check(text) to anon,authenticated;
commit;