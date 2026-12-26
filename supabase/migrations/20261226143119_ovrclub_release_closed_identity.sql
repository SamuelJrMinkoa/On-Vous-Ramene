begin;

-- The archived company and its events remain keyed to the original identity.
-- Only the Auth sign-in is retired; never touch a shared driver or personal access.
create function public.ovrclub_closed_identity_for_release(p_user uuid,p_business uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('user_id',u.id,'status',case
    when u.deleted_at is not null then 'released'
    when exists(select 1 from public.ovr_driver_profiles d where d.user_id=u.id)
      or exists(select 1 from public.user_roles r where r.user_id=u.id and r.role<>'professional')
      or not exists(select 1 from public.user_roles r where r.user_id=u.id and r.role='professional')
      then 'retained'
    else 'eligible' end)
  from club_closure_private.closures c
  join public.businesses b on b.id=c.business_id and b.owner_id=c.user_id
  join auth.users u on u.id=c.user_id
  where c.business_id=coalesce(p_business,c.business_id)
    and c.user_id=coalesce(p_user,c.user_id)
    and ((p_user is null) <> (p_business is null));
$$;
revoke all on function public.ovrclub_closed_identity_for_release(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.ovrclub_closed_identity_for_release(uuid,uuid) to service_role;

create function public.ovrclub_closed_identity_self_can_release()
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from auth.sessions where user_id=auth.uid() and id::text=auth.jwt()->>'session_id')
   and public.ovrclub_is_current_access_closed();
$$;
revoke all on function public.ovrclub_closed_identity_self_can_release() from public,anon,authenticated,service_role;
grant execute on function public.ovrclub_closed_identity_self_can_release() to authenticated;

create function public.ovrclub_admin_unreleased_businesses()
returns uuid[] language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or not public.is_ovr_admin() then raise exception 'Admin OVR requis.' using errcode='42501';end if;
  return coalesce((select array_agg(c.business_id) from club_closure_private.closures c
   where public.ovrclub_closed_identity_for_release(null,c.business_id)->>'status'='eligible'),'{}'::uuid[]);
end;$$;
revoke all on function public.ovrclub_admin_unreleased_businesses() from public,anon,authenticated,service_role;
grant execute on function public.ovrclub_admin_unreleased_businesses() to authenticated;
commit;
