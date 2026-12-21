-- Restrict OVR Admin to the verified owner account and require Supabase MFA.
-- No customer/business rows are deleted or rewritten by this migration.

create or replace function public.is_ovr_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce((select auth.jwt()->>'aal'), '') = 'aal2'
    and exists (
      select 1
      from auth.users u
      join public.user_roles r on r.user_id = u.id
      where u.id = (select auth.uid())
        and lower(u.email) = 'contact@onvousramene.fr'
        and u.email_confirmed_at is not null
        and r.role = 'admin'
    );
$$;

do $$
declare
  admin_user_id uuid;
begin
  select u.id into admin_user_id
  from auth.users u
  where lower(u.email) = 'contact@onvousramene.fr'
    and u.email_confirmed_at is not null;

  if admin_user_id is null then
    raise exception 'The designated, email-confirmed OVR Admin account was not found.';
  end if;

  if exists (
    select 1 from public.user_roles r
    where r.role = 'admin' and r.user_id <> admin_user_id
  ) then
    raise exception 'Another admin role exists; resolve it before the private OVR Admin bootstrap.';
  end if;

  insert into public.user_roles(user_id, role)
  values (admin_user_id, 'admin')
  on conflict (user_id) do update set role = excluded.role;

  insert into public.admin_permissions(user_id, permission, granted_by)
  values
    (admin_user_id, 'manage_customers', admin_user_id),
    (admin_user_id, 'manage_professionals', admin_user_id),
    (admin_user_id, 'manage_admins', admin_user_id),
    (admin_user_id, 'view_notifications', admin_user_id)
  on conflict (user_id, permission) do nothing;
end;
$$;

-- Public role-management RPCs may not create another administrator. The
-- one designated admin role is provisioned only by the trusted migration above.
create or replace function public.admin_set_user_role(target_user_id uuid, new_role text)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.has_ovr_permission('manage_admins') then
    raise exception 'Administrator management permission required.' using errcode = '42501';
  end if;
  if new_role not in ('customer', 'professional', 'admin') then
    raise exception 'Invalid role.' using errcode = '22023';
  end if;
  if new_role = 'admin' then
    raise exception 'Administrator access is limited to the designated OVR account.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = target_user_id) then
    raise exception 'Account not found.' using errcode = 'P0002';
  end if;
  if target_user_id = (select auth.uid()) then
    raise exception 'The active administrator role cannot be changed here.' using errcode = '42501';
  end if;
  insert into public.user_roles(user_id, role)
  values (target_user_id, new_role)
  on conflict (user_id) do update set role = excluded.role;
  delete from public.admin_permissions where user_id = target_user_id;
end;
$$;

revoke all on function public.is_ovr_admin() from public, anon;
grant execute on function public.is_ovr_admin() to authenticated;
revoke all on function public.admin_set_user_role(uuid, text) from public, anon;
grant execute on function public.admin_set_user_role(uuid, text) to authenticated;
