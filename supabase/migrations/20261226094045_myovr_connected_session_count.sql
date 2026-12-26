begin;
create schema myovr_session_private;
revoke all on schema myovr_session_private from public, anon, authenticated;
grant usage on schema myovr_session_private to authenticated;

create function myovr_session_private.manage(p_revoke uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  here uuid := nullif(auth.jwt()->>'session_id','')::uuid;
  answer jsonb;
begin
  if u is null or here is null or not exists (
    select 1 from public.user_roles where user_id=u and role='customer'
  ) or not exists (
    select 1 from auth.sessions s where s.id=here and s.user_id=u and s.oauth_client_id is null
      and (s.not_after is null or s.not_after>now())
  ) then raise exception 'Session myOVR requise' using errcode='42501'; end if;

  if p_revoke is not null then
    if p_revoke=here then
      raise exception 'Utilisez le bouton de déconnexion pour la session actuelle.' using errcode='22023';
    end if;
    delete from auth.sessions where user_id=u and id=p_revoke and id<>here;
    return jsonb_build_object('revoked',found);
  end if;

  with own as (
    select s.id, s.id=here as current_session,
      s.oauth_client_id is not null as app_session,
      coalesce(s.refreshed_at at time zone 'UTC',s.created_at) as last_seen,
      case
        when s.user_agent ~* 'iPhone|iPod' then 'iPhone'
        when s.user_agent ~* 'iPad' then 'iPad'
        when s.user_agent ~* 'Android' then 'Android'
        when s.user_agent ~* 'Windows' then 'Windows'
        when s.user_agent ~* 'Mac OS|Macintosh' then 'Mac'
        when s.user_agent ~* 'CrOS' then 'ChromeOS'
        when s.user_agent ~* 'Linux' then 'Linux'
        else 'Appareil non identifié' end as device,
      case
        when s.user_agent ~* 'Edg(e|A|iOS)?/' then 'Edge'
        when s.user_agent ~* 'OPR/|Opera/' then 'Opera'
        when s.user_agent ~* 'Firefox/|FxiOS/' then 'Firefox'
        when s.user_agent ~* 'Chrome/|CriOS/' then 'Chrome'
        when s.user_agent ~* 'Safari/' then 'Safari'
        else 'Navigateur non identifié' end as browser,
      case when s.ip is not null then network(set_masklen(s.ip,
        case family(s.ip) when 4 then 24 else 48 end))::text end as ip_range
    from auth.sessions s where s.user_id=u
      and (s.not_after is null or s.not_after>now())
  ), shown as (
    select * from own order by current_session desc,last_seen desc nulls last limit 100
  )
  select jsonb_build_object('count',(select count(*) from own),'sessions',
    coalesce(jsonb_agg(to_jsonb(shown) order by current_session desc,last_seen desc nulls last),'[]'::jsonb))
  into answer from shown;
  return answer;
end;$$;
revoke all on function myovr_session_private.manage(uuid) from public,anon,authenticated;
grant execute on function myovr_session_private.manage(uuid) to authenticated;

create function public.myovr_manage_own_sessions(p_revoke uuid default null)
returns jsonb language sql volatile security invoker set search_path=''
as $$ select myovr_session_private.manage(p_revoke); $$;
revoke all on function public.myovr_manage_own_sessions(uuid) from public,anon,authenticated;
grant execute on function public.myovr_manage_own_sessions(uuid) to authenticated;
commit;
