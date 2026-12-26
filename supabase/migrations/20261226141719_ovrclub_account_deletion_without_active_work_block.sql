begin;
alter table club_closure_private.closures add column closed_by uuid, add column reason text;

create or replace function public.ovrclub_can_start_closure()
returns boolean language sql stable security definer set search_path='' as $f$
 select public.ovr_professional_aal_satisfied()
   and exists(select 1 from public.user_roles where user_id=auth.uid() and role='professional')
   and exists(select 1 from auth.sessions where user_id=auth.uid() and id::text=auth.jwt()->>'session_id')
   and not public.ovrclub_is_current_access_closed();
$f$;
-- Access is withdrawn; operational records remain available to OVR staff.
create or replace function public.ovrclub_prepare_closure_code(p_user uuid,p_email text,p_challenge uuid,p_digest text)
returns text language plpgsql security definer set search_path='' as $f$
declare biz uuid; existing club_closure_private.challenges;
begin
 if p_user is null or p_challenge is null or p_digest is null or p_digest !~ '^[0-9a-f]{64}$' or
    not exists(select 1 from auth.users where id=p_user and email_confirmed_at is not null and lower(email)=lower(p_email))
    or not exists(select 1 from public.user_roles where user_id=p_user and role='professional') then return 'not_allowed';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('club_closure:'||p_user::text,0));
 if exists(select 1 from club_closure_private.closures where user_id=p_user) then return 'closed';end if;
 select id into biz from public.businesses where owner_id=p_user for update;
 if not found then return 'not_allowed';end if;
 select * into existing from club_closure_private.challenges where user_id=p_user for update;
 if found and existing.sent_at>now()-interval '60 seconds' then return 'too_soon';end if;
 insert into club_closure_private.challenges(user_id,business_id,challenge_id,email,digest)
 values(p_user,biz,p_challenge,lower(p_email),p_digest)
 on conflict (user_id) do update set business_id=excluded.business_id,challenge_id=excluded.challenge_id,email=excluded.email,
 digest=excluded.digest,sent_at=now(),attempts=0,consumed_at=null;
 return 'prepared';
end;$f$;

create function public.ovrclub_confirm_deletion(p_user uuid,p_email text,p_challenge uuid,p_digest text,p_confirmation text,p_reason text)
returns text language plpgsql security definer set search_path='' as $f$
declare c club_closure_private.challenges; biz uuid;
begin
 if p_confirmation is distinct from 'SUPPRIMER' or coalesce(p_reason,'') not in ('not_using','price','technical','unsatisfied','privacy','other','no_answer') or p_user is null or p_challenge is null or p_digest is null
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
 insert into club_closure_private.closures(user_id,business_id,closed_by,reason) values(p_user,biz,p_user,p_reason);
 delete from club_closure_private.challenges where user_id=p_user;
 return 'deleted';
end;$f$;

revoke all on function public.ovrclub_confirm_deletion(uuid,text,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.ovrclub_confirm_deletion(uuid,text,uuid,text,text,text) to service_role;

create function public.ovrclub_admin_delete_account(p_business uuid,p_confirmation text,p_reason text)
returns text language plpgsql security definer set search_path='' as $f$
declare actor uuid:=auth.uid(); owner uuid;
begin
 if actor is null or not public.is_ovr_admin() or not exists(select 1 from auth.sessions where user_id=actor and id::text=auth.jwt()->>'session_id') then raise exception 'Admin OVR requis.' using errcode='42501';end if;
 if p_confirmation is distinct from 'SUPPRIMER' or length(btrim(coalesce(p_reason,''))) not between 3 and 500 then return 'invalid_confirmation';end if;
 select owner_id into owner from public.businesses where id=p_business;
 if not found or owner=actor then return 'not_allowed';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('club_closure:'||owner::text,0));
 perform 1 from public.businesses where id=p_business and owner_id=owner for update;
 if not found or not exists(select 1 from public.user_roles where user_id=owner and role='professional')
   or exists(select 1 from public.user_roles where user_id=owner and role='admin') then return 'not_allowed';end if;
 if exists(select 1 from club_closure_private.closures where business_id=p_business) then return 'closed';end if;
 insert into club_closure_private.closures(user_id,business_id,closed_by,reason)
 values(owner,p_business,actor,btrim(p_reason));
 delete from club_closure_private.challenges where user_id=owner;
 return 'deleted';
end;$f$;

create function public.ovrclub_admin_deleted_businesses()
returns uuid[] language plpgsql stable security definer set search_path='' as $f$
begin
 if auth.uid() is null or not public.is_ovr_admin() then raise exception 'Admin OVR requis.' using errcode='42501';end if;
 return coalesce((select array_agg(business_id) from club_closure_private.closures),'{}'::uuid[]);
end;$f$;
revoke all on function public.ovrclub_admin_delete_account(uuid,text,text),public.ovrclub_admin_deleted_businesses() from public,anon,authenticated;
grant execute on function public.ovrclub_admin_delete_account(uuid,text,text),public.ovrclub_admin_deleted_businesses() to authenticated;

-- Do not block management of existing events; a closed account cannot create new events.
create or replace function club_closure_private.require_open_business_for_active_event()
returns trigger language plpgsql security definer set search_path='' as $f$
begin
 if tg_op='UPDATE' and new.business_id is not distinct from old.business_id then return new;end if;
 perform 1 from public.businesses where id=new.business_id for update;
 if exists(select 1 from club_closure_private.closures where business_id=new.business_id) then
   raise exception 'OVR Club access is closed for this business.' using errcode='42501';
 end if;
 return new;
end;$f$;
commit;
