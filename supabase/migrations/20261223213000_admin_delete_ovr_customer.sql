begin;
create or replace function public.admin_delete_ovr_customer(actor_user_id uuid, actor_session_id uuid, target_user_id uuid, confirmation text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if auth.role() is distinct from 'service_role' or actor_user_id is null or actor_session_id is null
     or target_user_id is null or actor_user_id = target_user_id or confirmation is distinct from 'SUPPRIMER'
  then raise exception 'Action non autorisée.' using errcode = '42501'; end if;
  if not exists (
    select 1 from public.user_roles r join auth.users u on u.id = r.user_id
    where r.user_id = actor_user_id and r.role = 'admin' and lower(u.email) = 'contact@onvousramene.fr' and u.email_confirmed_at is not null
  ) or not exists (
    select 1 from public.email_mfa_sessions m join auth.sessions s on s.id = m.session_id and s.user_id = m.user_id
    where m.user_id = actor_user_id and m.session_id = actor_session_id and m.verified_until > now()
  ) then raise exception 'Session administrateur vérifiée requise.' using errcode = '42501'; end if;
  set local lock_timeout = '2s';
  lock table public.customer_bookings in share row exclusive mode;
  perform 1 from auth.users u where u.id = target_user_id for update;
  if not found or not exists (
    select 1 from public.user_roles r where r.user_id = target_user_id and r.role = 'customer'
  ) or exists (
    select 1 from public.user_roles r where r.user_id = target_user_id and r.role <> 'customer'
  ) then raise exception 'Compte particulier introuvable.' using errcode = '42501'; end if;
  if exists (select 1 from public.customer_bookings b where b.user_id = target_user_id)
  then raise exception 'Ce compte est associé à des réservations.' using errcode = '23503'; end if;
  perform public.delete_ovr_customer_account(target_user_id);
  if exists (select 1 from auth.users u where u.id = target_user_id)
  then raise exception 'La suppression n’a pas abouti.'; end if;
  return true;
end; $$;
revoke all on function public.admin_delete_ovr_customer(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_delete_ovr_customer(uuid, uuid, uuid, text) to service_role;
commit;