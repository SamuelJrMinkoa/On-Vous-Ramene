-- OVR Club account deletion after explicit ownership verification.
-- Historical event requests are never silently removed by this routine.
create or replace function public.delete_ovr_professional_account(target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Server authorization required.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.user_roles where user_id = target_user_id and role = 'professional') then
    raise exception 'OVR Club account not found.' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.admin_permissions where user_id = target_user_id or granted_by = target_user_id)
     or exists (select 1 from public.admin_request_notes where admin_id = target_user_id) then
    raise exception 'This account has administrative records and requires review.' using errcode = '23503';
  end if;
  if exists (
    select 1 from public.event_requests e
    join public.businesses b on b.id = e.business_id
    where b.owner_id = target_user_id or e.created_by = target_user_id
  ) then
    raise exception 'This business has event requests that must be retained and reviewed.' using errcode = '23503';
  end if;

  delete from public.web_push_subscriptions where user_id = target_user_id;
  delete from public.account_consents where user_id = target_user_id;
  delete from public.admin_notifications where user_id = target_user_id;
  delete from public.professional_onboarding where user_id = target_user_id;
  delete from public.professional_security_settings where user_id = target_user_id;
  delete from public.businesses where owner_id = target_user_id;
  delete from public.user_roles where user_id = target_user_id and role = 'professional';
  delete from public.profiles where id = target_user_id;
  delete from auth.users where id = target_user_id;
  if not found then
    raise exception 'Authentication account was not deleted.' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function public.delete_ovr_professional_account(uuid) from public, anon, authenticated;
grant execute on function public.delete_ovr_professional_account(uuid) to service_role;
