begin;
-- Draft for local contract tests. Do not deploy before applying and testing the OVR Club access guards.

create schema club_closure_private;
revoke all on schema club_closure_private from public,anon,authenticated;
create table club_closure_private.closures (
 user_id uuid primary key,
 business_id uuid not null unique references public.businesses(id) on delete restrict,
 closed_at timestamptz not null default now()
);
create table club_closure_private.challenges (
 user_id uuid primary key references auth.users(id) on delete cascade,
 business_id uuid not null references public.businesses(id) on delete cascade,
 challenge_id uuid not null unique,
 email text not null,
 digest text not null check(digest ~ '^[0-9a-f]{64}$'),
 sent_at timestamptz not null default now(),
 attempts integer not null default 0 check(attempts between 0 and 5),
 consumed_at timestamptz
);
alter table club_closure_private.closures enable row level security;
alter table club_closure_private.challenges enable row level security;
revoke all on all tables in schema club_closure_private from public,anon,authenticated;

create function public.ovrclub_is_current_access_closed()
returns boolean language sql stable security definer set search_path='' as $f$
 select exists(select 1 from club_closure_private.closures where user_id=auth.uid());
$f$;
revoke all on function public.ovrclub_is_current_access_closed() from public,anon;
grant execute on function public.ovrclub_is_current_access_closed() to authenticated;

create function club_closure_private.active_business_work(p_business uuid)
returns boolean language sql stable security definer set search_path='' as $f$
 select exists(select 1 from public.event_requests x where x.business_id=p_business and (
  x.status in ('submitted','under_review') or (x.status='accepted' and (x.event_date is null or x.event_date>=current_date))
 ));
$f$;
revoke all on function club_closure_private.active_business_work(uuid) from public,anon,authenticated;

create function public.ovrclub_prepare_closure_code(p_user uuid,p_email text,p_challenge uuid,p_digest text)
returns text language plpgsql security definer set search_path='' as $f$
declare biz uuid; existing club_closure_private.challenges;
begin
 if p_user is null or p_challenge is null or p_digest is null or p_digest !~ '^[0-9a-f]{64}$' or
    not exists(select 1 from auth.users where id=p_user and email_confirmed_at is not null and lower(email)=lower(p_email))
    or not exists(select 1 from public.user_roles where user_id=p_user and role='professional') then return 'not_allowed';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('club_closure:'||p_user::text,0));
 if exists(select 1 from club_closure_private.closures where user_id=p_user) then return 'closed';end if;
 select id into biz from public.businesses where owner_id=p_user;
 if not found then return 'not_allowed';end if;
 if club_closure_private.active_business_work(biz) then return 'active_work';end if;
 select * into existing from club_closure_private.challenges where user_id=p_user for update;
 if found and existing.sent_at>now()-interval '60 seconds' then return 'too_soon';end if;
 insert into club_closure_private.challenges(user_id,business_id,challenge_id,email,digest)
 values(p_user,biz,p_challenge,lower(p_email),p_digest)
 on conflict (user_id) do update set business_id=excluded.business_id,challenge_id=excluded.challenge_id,email=excluded.email,
 digest=excluded.digest,sent_at=now(),attempts=0,consumed_at=null;
 return 'prepared';
end;$f$;

create function public.ovrclub_clear_unsent_closure_code(p_user uuid,p_challenge uuid)
returns boolean language plpgsql security definer set search_path='' as $f$
begin
 delete from club_closure_private.challenges where user_id=p_user and challenge_id=p_challenge and attempts=0 and consumed_at is null;
 return found;
end;$f$;

create function public.ovrclub_confirm_closure(p_user uuid,p_email text,p_challenge uuid,p_digest text,p_confirmation text)
returns text language plpgsql security definer set search_path='' as $f$
declare c club_closure_private.challenges; biz uuid;
begin
 if p_confirmation is distinct from 'FERMER' or p_user is null or p_challenge is null or p_digest is null
    or p_digest !~ '^[0-9a-f]{64}$' or not exists(
    select 1 from auth.users where id=p_user and email_confirmed_at is not null and lower(email)=lower(p_email))
    or not exists(select 1 from public.user_roles where user_id=p_user and role='professional') then return 'not_allowed';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('club_closure:'||p_user::text,0));
 if exists(select 1 from club_closure_private.closures where user_id=p_user) then return 'closed';end if;
 select * into c from club_closure_private.challenges where user_id=p_user and challenge_id=p_challenge for update;
 if not found or c.email is distinct from lower(p_email) or c.consumed_at is not null or
    c.sent_at<=now()-interval '10 minutes' then return 'expired';end if;
 if c.attempts>=5 then return 'too_many_attempts';end if;
 if c.digest is distinct from p_digest then
   update club_closure_private.challenges set attempts=attempts+1 where user_id=p_user;
   return 'wrong_code';
 end if;
 select id into biz from public.businesses where owner_id=p_user for update;
 if not found or biz is distinct from c.business_id then return 'not_allowed';end if;
 if club_closure_private.active_business_work(biz) then return 'active_work';end if;
 insert into club_closure_private.closures(user_id,business_id) values(p_user,biz);
 update club_closure_private.challenges set consumed_at=now() where user_id=p_user;
 return 'closed';
end;$f$;
revoke all on function public.ovrclub_prepare_closure_code(uuid,text,uuid,text),
 public.ovrclub_clear_unsent_closure_code(uuid,uuid),public.ovrclub_confirm_closure(uuid,text,uuid,text,text)
 from public,anon,authenticated;
grant execute on function public.ovrclub_prepare_closure_code(uuid,text,uuid,text),
 public.ovrclub_clear_unsent_closure_code(uuid,uuid),public.ovrclub_confirm_closure(uuid,text,uuid,text,text)
 to service_role;

-- Draft. Installed only after scope tests on all known Club entry points.

create or replace function public.ovr_professional_aal_satisfied()
returns boolean language sql stable security definer set search_path='' as $f$
 select case
  when (select auth.uid()) is null then false
  when public.is_ovr_admin() then true
  when exists(select 1 from public.user_roles where user_id=(select auth.uid()) and role='professional')
   then not public.ovrclub_is_current_access_closed() and public.ovr_email_mfa_satisfied()
  else true
 end;
$f$;
create or replace function public.owns_business(target_business_id uuid)
returns boolean language sql stable security definer set search_path='' as $f$
 select not public.ovrclub_is_current_access_closed() and exists(
   select 1 from public.businesses b where b.id=target_business_id and b.owner_id=(select auth.uid())
 );
$f$;
-- The app's Club security settings RPC must not be callable after closure, even with an MFA token.
create or replace function public.set_ovr_professional_mfa_required(enable_mfa boolean)
returns public.professional_security_settings language plpgsql security definer set search_path='' as $f$
declare u uuid:=auth.uid(); saved public.professional_security_settings;
begin
 if u is null or public.ovrclub_is_current_access_closed() or not exists(
   select 1 from public.user_roles where user_id=u and role='professional') then
   raise exception 'Professional account required.' using errcode='42501';end if;
 if not public.ovr_email_mfa_satisfied() then raise exception 'Email verification is required.' using errcode='42501';end if;
 if enable_mfa is distinct from true then raise exception 'OVR Club requires email verification for every account.' using errcode='42501';end if;
 insert into public.professional_security_settings(user_id,mfa_required,updated_at)
 values(u,true,now()) on conflict(user_id) do update set mfa_required=true,updated_at=now() returning * into saved;
 return saved;
end;$f$;
create function public.ovrclub_can_start_closure() returns boolean language sql stable security definer set search_path='' as $f$
 select public.ovr_professional_aal_satisfied() and exists (
  select 1 from public.user_roles where user_id=auth.uid() and role='professional'
 );
$f$;
revoke all on function public.ovrclub_can_start_closure() from public,anon,authenticated;
grant execute on function public.ovrclub_can_start_closure() to authenticated;
-- Serialize the creation/reopening of pending events with closure of their owning Club.
create function club_closure_private.require_open_business_for_active_event()
returns trigger language plpgsql security definer set search_path='' as $f$
begin
 if new.status in ('submitted','under_review')
 or (new.status='accepted' and (new.event_date is null or new.event_date>=current_date)) then
   perform 1 from public.businesses where id=new.business_id for update;
   if exists(select 1 from club_closure_private.closures where business_id=new.business_id) then
     raise exception 'OVR Club access is closed for this business.' using errcode='42501';
   end if;
 end if;
 return new;
end;$f$;
revoke all on function club_closure_private.require_open_business_for_active_event() from public,anon,authenticated;
create trigger enforce_open_club_for_active_event
 before insert or update of status,event_date,business_id on public.event_requests
 for each row execute function club_closure_private.require_open_business_for_active_event();
-- Prevent alternate self-service reads across retained Club records, without changing admin access.
do $policy$
declare t text;
begin
 foreach t in array array['businesses','event_requests','professional_notifications','professional_onboarding',
 'professional_quotes','professional_security_settings','ovrclub_tariff_items','ovrclub_tariff_versions',
 'business_status_history'] loop
   if to_regclass('public.'||t) is null then raise exception 'Expected OVR Club table missing: %',t;end if;
   execute format('create policy club_open_account_gate on public.%I as restrictive for all to authenticated
      using ((select public.is_ovr_admin()) or not (select public.ovrclub_is_current_access_closed()))
      with check ((select public.is_ovr_admin()) or not (select public.ovrclub_is_current_access_closed()))',t);
 end loop;
end
$policy$;

commit;
