begin;
create function public.ovr_driver_secret_question_self()
returns text language sql stable security definer set search_path='' as $fn$
 select a.question_id from public.ovr_driver_secret_answers a
 join public.ovr_driver_profiles d on d.user_id=a.user_id
 join auth.users u on u.id=a.user_id
 where a.user_id=auth.uid() and public.ovr_driver_current_session() is not null
 and exists(select 1 from public.ovr_driver_secret_sessions s where s.session_id=public.ovr_driver_current_session()
 and s.user_id=a.user_id and s.verified_until>now())
 and d.state in ('active','pending') and d.archived_at is null
 and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now());
$fn$;
revoke all on function public.ovr_driver_secret_question_self() from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_secret_question_self() to authenticated;
commit;
notify pgrst,'reload schema';
