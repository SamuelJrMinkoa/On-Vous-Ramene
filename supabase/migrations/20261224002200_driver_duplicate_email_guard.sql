begin;
create function public.ovr_driver_invite_account_state(p_email text,p_code text) returns text
language sql stable security definer set search_path='' as $$
 select case
   when not coalesce(public.ovr_driver_invite_check(p_email,p_code),false) then 'invalid'
   when exists (select 1 from auth.users u where lower(u.email)=lower(btrim(p_email))) then 'existing'
   else 'new'
 end;
$$;
revoke all on function public.ovr_driver_invite_account_state(text,text) from public,anon,authenticated;
grant execute on function public.ovr_driver_invite_account_state(text,text) to anon,authenticated;
commit;