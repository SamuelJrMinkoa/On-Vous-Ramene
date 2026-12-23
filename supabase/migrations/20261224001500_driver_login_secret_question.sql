begin;
create table public.ovr_driver_secret_answers (
 user_id uuid primary key references auth.users(id) on delete cascade,
 question_id text not null check (question_id in ('premier_amour','animal','equipe','pays','film','voiture')),
 answer_hash text not null,
 attempts smallint not null default 0,
 locked_until timestamptz
);
create table public.ovr_driver_secret_sessions (
 session_id uuid primary key references auth.sessions(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 verified_until timestamptz not null
);
alter table public.ovr_driver_secret_answers enable row level security;
alter table public.ovr_driver_secret_sessions enable row level security;
revoke all on public.ovr_driver_secret_answers,public.ovr_driver_secret_sessions from public,anon,authenticated;

create function public.ovr_driver_current_session() returns uuid language sql stable security definer set search_path='' as $$
 select id from auth.sessions where user_id=auth.uid() and id::text=auth.jwt()->>'session_id'
 and (not_after is null or not_after>now());
$$;
create function public.ovr_driver_secret_unlocked() returns boolean language sql stable security definer set search_path='' as $$
 select exists (select 1 from public.ovr_driver_secret_sessions s
  where s.session_id=public.ovr_driver_current_session() and s.user_id=auth.uid() and s.verified_until>now());
$$;
create function public.ovr_driver_secret_enroll(p_question_id text,p_answer text,p_invitation_code text default null)
 returns boolean language plpgsql security definer set search_path='' as $$
 declare v_id uuid:=auth.uid(); v_session uuid:=public.ovr_driver_current_session(); v_email text; v_created uuid;
 begin
  if v_id is null or v_session is null or p_question_id is null or p_question_id not in ('premier_amour','animal','equipe','pays','film','voiture')
  or p_answer is null or octet_length(btrim(p_answer)) not between 12 and 64 then return false; end if;
  select lower(email) into v_email from auth.users where id=v_id and email_confirmed_at is not null;
  if not found or v_email is null then return false; end if;
  if not exists(select 1 from public.ovr_driver_profiles where user_id=v_id and state in ('active','pending'))
     and not coalesce(public.ovr_driver_invite_check(v_email,p_invitation_code),false) then return false; end if;
  insert into public.ovr_driver_secret_answers(user_id,question_id,answer_hash)
    values(v_id,p_question_id,extensions.crypt(btrim(p_answer),extensions.gen_salt('bf',10)))
    on conflict(user_id) do nothing returning user_id into v_created;
  if v_created is null then return false; end if;
  insert into public.ovr_driver_secret_sessions(session_id,user_id,verified_until)
   values(v_session,v_id,now()+interval '1 hour')
   on conflict(session_id) do update set verified_until=excluded.verified_until;
  return true;
 end;
$$;
create function public.ovr_driver_secret_verify(p_answer text) returns text language plpgsql security definer set search_path='' as $$
 declare v_id uuid:=auth.uid(); v_session uuid:=public.ovr_driver_current_session(); v_row public.ovr_driver_secret_answers%rowtype;
 begin
  if v_id is null or v_session is null then return 'invalid'; end if;
  select * into v_row from public.ovr_driver_secret_answers where user_id=v_id for update;
  if not found then return 'invalid'; end if;
  if v_row.locked_until>now() then return 'try_later'; end if;
  if v_row.locked_until is not null then
   update public.ovr_driver_secret_answers set attempts=0,locked_until=null where user_id=v_id;
   v_row.attempts:=0;
  end if;
  if p_answer is null or octet_length(btrim(p_answer)) not between 12 and 64
     or extensions.crypt(btrim(p_answer),v_row.answer_hash) is distinct from v_row.answer_hash then
   update public.ovr_driver_secret_answers set attempts=v_row.attempts+1,
      locked_until=case when v_row.attempts>=4 then now()+interval '15 minutes' else null end
      where user_id=v_id;
   return case when v_row.attempts>=4 then 'try_later' else 'invalid' end;
  end if;
  update public.ovr_driver_secret_answers set attempts=0,locked_until=null where user_id=v_id;
  insert into public.ovr_driver_secret_sessions(session_id,user_id,verified_until)
   values(v_session,v_id,now()+interval '1 hour')
   on conflict(session_id) do update set verified_until=excluded.verified_until;
  return 'verified';
 end;
$$;
create or replace function public.ovr_driver_profile_self() returns jsonb language sql stable security definer set search_path='' as $$
 select case
   when a.user_id is null and d.state in ('active','pending') then jsonb_build_object('state','secret_setup')
   when a.user_id is not null and not public.ovr_driver_secret_unlocked() then jsonb_build_object('state','secret_required','question_id',a.question_id)
   else jsonb_build_object('state',d.state,'photo_status',d.photo_status,'photo_reason',d.photo_reason)
 end
 from (select auth.uid() as user_id) u
 left join public.ovr_driver_profiles d on d.user_id=u.user_id
 left join public.ovr_driver_secret_answers a on a.user_id=u.user_id
 where public.ovr_driver_current_session() is not null and (d.user_id is not null or a.user_id is not null);
$$;
create or replace function public.ovr_driver_submit_photo(p_code text default null,p_first_name text default null,p_last_name text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_id uuid:=auth.uid(); v_email text; v_claimed text;
begin
 if v_id is null or not coalesce(public.ovr_driver_secret_unlocked(),false) or not exists (
   select 1 from storage.objects o where o.bucket_id='ovr-driver-portraits' and o.name=v_id::text||'/portrait.jpg'
     and o.owner_id=v_id::text and o.metadata->>'mimetype'='image/jpeg' and o.metadata->>'size' ~ '^[0-9]{1,8}$'
     and (o.metadata->>'size')::integer between 1 and 2097152
 ) then return false; end if;
 if exists(select 1 from public.ovr_driver_profiles where user_id=v_id) then
   update public.ovr_driver_profiles set photo_status='pending',photo_reason=null
   where user_id=v_id and state='pending' and photo_status='rejected';
   return found;
 end if;
 if p_code is null or p_code !~ '^[0-9A-Fa-f]{32}$' or p_first_name is null or p_last_name is null or
 char_length(btrim(p_first_name)) not between 1 and 80 or char_length(btrim(p_last_name)) not between 1 and 80 then return false; end if;
 select lower(u.email) into v_email from auth.users u where u.id=v_id and u.email_confirmed_at is not null;
 if not found or v_email is null then return false; end if;
 update public.ovr_driver_invitations set claimed_at=now() where email=v_email and digest=extensions.digest(lower(p_code),'sha256')
 and claimed_at is null and expires_at>now() returning email into v_claimed;
 if not found then return false; end if;
 insert into public.ovr_driver_profiles(user_id,first_name,last_name,state,photo_status)
 values(v_id,btrim(p_first_name),btrim(p_last_name),'pending','pending');
 return true;
end $$;

revoke all on function public.ovr_driver_current_session(),public.ovr_driver_secret_unlocked(),
 public.ovr_driver_secret_enroll(text,text,text),public.ovr_driver_secret_verify(text) from public,anon,authenticated;
grant execute on function public.ovr_driver_secret_enroll(text,text,text),public.ovr_driver_secret_verify(text) to authenticated;
commit;