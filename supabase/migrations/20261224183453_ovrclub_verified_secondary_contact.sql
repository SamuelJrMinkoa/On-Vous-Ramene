begin;
create schema ovrclub_contact_private;
revoke all on schema ovrclub_contact_private from public, anon, authenticated;
create table ovrclub_contact_private.secondary (
 user_id uuid primary key references auth.users(id) on delete cascade,
 email text not null,
 verified_at timestamptz not null default now()
);
create table ovrclub_contact_private.challenge (
 user_id uuid primary key references auth.users(id) on delete cascade,
 token uuid unique not null, email text not null,
 digest text not null check(digest ~ '^[0-9a-f]{64}$'),
 sent_at timestamptz not null default now(),
 window_start timestamptz not null default now(),
 send_count int not null default 1,
 attempts int not null default 0,
 consumed boolean not null default false
);
alter table ovrclub_contact_private.secondary enable row level security;
alter table ovrclub_contact_private.challenge enable row level security;
revoke all on all tables in schema ovrclub_contact_private from public, anon, authenticated;

create function ovrclub_contact_private.require_member() returns uuid
language plpgsql stable security definer set search_path='' as $f$
declare u uuid := auth.uid();
begin
 if u is null or public.ovr_professional_aal_satisfied() is not true or not exists
   (select 1 from public.user_roles where user_id=u and role='professional')
 then raise exception 'Verified Club session required' using errcode='42501';end if;
 return u;
end;$f$;
revoke all on function ovrclub_contact_private.require_member() from public,anon,authenticated;

create function public.ovrclub_secondary_email(p_remove boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $f$
declare u uuid := ovrclub_contact_private.require_member(); s ovrclub_contact_private.secondary;
begin
 if p_remove then
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('club-contact:'||u::text,0));
  -- Keep the rate-limit window; invalidate the pending code without deleting its record.
  update ovrclub_contact_private.challenge set consumed=true where user_id=u;
  delete from ovrclub_contact_private.secondary where user_id=u;
 end if;
 select * into s from ovrclub_contact_private.secondary where user_id=u;
 return jsonb_build_object('email',s.email,'verifiedAt',s.verified_at);
end;$f$;

create function public.ovrclub_prepare_secondary_email(p_user uuid,p_email text,p_token uuid,p_digest text) returns text
language plpgsql security definer set search_path='' as $f$
declare c ovrclub_contact_private.challenge; e text:=lower(btrim(p_email)); w timestamptz:=now(); n int:=1;
begin
 if p_user is null or p_token is null or p_digest is null or p_digest !~ '^[0-9a-f]{64}$'
 or e is null or length(e)>254 or e !~ '^[A-Za-z0-9.!#$%&''*+/=?^_`{|}~-]+@[A-Za-z0-9-]+([.][A-Za-z0-9-]+)+$'
 or not exists(select 1 from auth.users where id=p_user and email_confirmed_at is not null and lower(email)<>e)
 or not exists(select 1 from public.user_roles where user_id=p_user and role='professional') then return 'invalid';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('club-contact:'||p_user::text,0));
 if exists(select 1 from ovrclub_contact_private.secondary where user_id=p_user and email=e) then return 'verified';end if;
 select * into c from ovrclub_contact_private.challenge where user_id=p_user for update;
 if found then
  if c.sent_at>now()-interval '90 seconds' then return 'limited';end if;
  if c.window_start>now()-interval '1 hour' then
   if c.send_count>=4 then return 'limited';end if;
   w:=c.window_start;n:=c.send_count+1;
  end if;
 end if;
 insert into ovrclub_contact_private.challenge(user_id,email,token,digest,window_start,send_count)
 values(p_user,e,p_token,p_digest,w,n)
 on conflict (user_id) do update set email=e,token=p_token,digest=p_digest,sent_at=now(),
 window_start=w,send_count=n,attempts=0,consumed=false;
 return 'prepared';
end;$f$;

create function public.ovrclub_confirm_secondary_email(p_user uuid,p_token uuid,p_digest text) returns text
language plpgsql security definer set search_path='' as $f$
declare c ovrclub_contact_private.challenge;
begin
 if p_user is null or p_token is null or p_digest is null or p_digest !~ '^[0-9a-f]{64}$' then return 'invalid';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('club-contact:'||p_user::text,0));
 select * into c from ovrclub_contact_private.challenge where user_id=p_user and token=p_token for update;
 if not found or c.consumed or c.attempts>=5 or c.sent_at<=now()-interval '10 minutes'
 or not exists(select 1 from auth.users where id=p_user and email_confirmed_at is not null and lower(email)<>c.email)
 or not exists(select 1 from public.user_roles where user_id=p_user and role='professional') then return 'expired';end if;
 if c.digest is distinct from p_digest then
  update ovrclub_contact_private.challenge set attempts=attempts+1 where user_id=p_user;
  return 'incorrect';
 end if;
 insert into ovrclub_contact_private.secondary(user_id,email) values(p_user,c.email)
 on conflict(user_id) do update set email=excluded.email,verified_at=now();
 update ovrclub_contact_private.challenge set consumed=true where user_id=p_user;
 return 'verified';
end;$f$;
revoke all on function public.ovrclub_secondary_email(boolean),public.ovrclub_prepare_secondary_email(uuid,text,uuid,text),
 public.ovrclub_confirm_secondary_email(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.ovrclub_secondary_email(boolean) to authenticated;
grant execute on function public.ovrclub_prepare_secondary_email(uuid,text,uuid,text),public.ovrclub_confirm_secondary_email(uuid,uuid,text) to service_role;
commit;
