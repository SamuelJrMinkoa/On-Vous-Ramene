begin;
set local lock_timeout='3s';
alter table public.ovr_driver_secret_answers
 drop constraint ovr_driver_secret_answers_question_id_check,
 add constraint ovr_driver_secret_answers_question_id_check check (question_id in ('premier_amour','animal','equipe','pays','film','voiture','phrase_film','phrase_aventure','phrase_devise','phrase_cafe','phrase_carnet','phrase_cle','pref_equipe','nom_jeune_fille_mere','premiere_banque','dernier_pays'));
alter table public.ovr_driver_signup_drafts
 alter column question_id drop not null,
 alter column answer_hash drop not null,
 add constraint ovr_driver_signup_drafts_optional_secret_check check ((question_id is null) = (answer_hash is null));

CREATE OR REPLACE FUNCTION public.ovr_driver_secret_unlocked()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select public.ovr_driver_current_session() is not null and (
   exists (select 1 from public.ovr_driver_secret_sessions s
    where s.session_id=public.ovr_driver_current_session() and s.user_id=auth.uid() and s.verified_until>now())
   or (
    exists (select 1 from public.ovr_driver_profiles d where d.user_id=auth.uid() and d.state in ('active','pending'))
    and exists (select 1 from auth.users u where u.id=auth.uid() and u.email_confirmed_at is not null)
    and not exists (select 1 from public.ovr_driver_secret_answers a where a.user_id=auth.uid())
   )
 );
$function$;

CREATE OR REPLACE FUNCTION public.ovr_driver_profile_self()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select case
   when a.user_id is not null and not public.ovr_driver_secret_unlocked() then jsonb_build_object('state','secret_required','question_id',a.question_id)
   else jsonb_build_object('state',d.state,'photo_status',d.photo_status,'photo_reason',d.photo_reason,'secret_enabled',a.user_id is not null)
 end
 from (select auth.uid() as user_id) u
 left join public.ovr_driver_profiles d on d.user_id=u.user_id
 left join public.ovr_driver_secret_answers a on a.user_id=u.user_id
 where public.ovr_driver_current_session() is not null and (d.user_id is not null or a.user_id is not null);
$function$;

CREATE OR REPLACE FUNCTION public.ovr_driver_secret_enroll(p_question_id text, p_answer text, p_invitation_code text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
 declare v_id uuid:=auth.uid(); v_session uuid:=public.ovr_driver_current_session(); v_email text; v_created uuid;
 begin
  if v_id is null or v_session is null or p_question_id is null or p_question_id not in ('premier_amour','animal','equipe','pays','film','voiture','phrase_film','phrase_aventure','phrase_devise','phrase_cafe','phrase_carnet','phrase_cle','pref_equipe','nom_jeune_fille_mere','premiere_banque','dernier_pays')
  or p_answer is null or char_length(btrim(p_answer))<3 or octet_length(btrim(p_answer))>64 then return false; end if;
  select lower(email) into v_email from auth.users where id=v_id and email_confirmed_at is not null for update;
  if not found or v_email is null then return false; end if;
  if not exists(select 1 from public.ovr_driver_profiles where user_id=v_id and state in ('active','pending'))
     and not coalesce(public.ovr_driver_invite_check(v_email,p_invitation_code),false) then return false; end if;
  insert into public.ovr_driver_secret_answers(user_id,question_id,answer_hash)
    values(v_id,p_question_id,extensions.crypt(btrim(p_answer),extensions.gen_salt('bf',10)))
    on conflict(user_id) do nothing returning user_id into v_created;
  if v_created is null then return false; end if;
  delete from public.ovr_driver_secret_sessions where user_id=v_id;
  insert into public.ovr_driver_secret_sessions(session_id,user_id,verified_until)
   values(v_session,v_id,now()+interval '1 hour')
   on conflict(session_id) do update set verified_until=excluded.verified_until;
  return true;
 end;
$function$;

CREATE OR REPLACE FUNCTION public.ovr_driver_secret_verify(p_answer text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  if p_answer is null or octet_length(btrim(p_answer)) not between 3 and 64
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
$function$;

CREATE OR REPLACE FUNCTION public.ovr_driver_stage_signup(p_email text, p_code text, p_first_name text, p_last_name text, p_preferences jsonb, p_question_id text, p_answer text, p_photo_base64 text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_email text:=lower(btrim(p_email)); v_digest bytea; v_until timestamptz; v_jpg bytea;
 v_claim text; v_existing public.ovr_driver_signup_drafts%rowtype; v_attempt integer:=1;
 v_question text:=nullif(btrim(p_question_id),''); v_answer text:=nullif(btrim(p_answer),'');
 k text; v_items jsonb; v_choices text[]; v_allowed text[];
begin
 if v_email is null or char_length(v_email)>254 or p_code is null or p_code !~ '^[0-9A-Fa-f]{32}$' then return null; end if;
 select i.digest,i.expires_at into v_digest,v_until from public.ovr_driver_invitations i
  where i.email=v_email and i.digest=extensions.digest(lower(p_code),'sha256') and i.redeemed_at is not null and i.claimed_at is null and i.expires_at>now() for update;
 if not found or exists(select 1 from auth.users u where lower(u.email)=v_email) then return null; end if;
 if p_first_name is null or p_last_name is null or char_length(btrim(p_first_name)) not between 1 and 80
 or char_length(btrim(p_last_name)) not between 1 and 80
 or (v_question is null) <> (v_answer is null)
 or (v_question is not null and (
   v_question not in ('premier_amour','animal','equipe','pays','film','voiture','phrase_film','phrase_aventure','phrase_devise','phrase_cafe','phrase_carnet','phrase_cle','pref_equipe','nom_jeune_fille_mere','premiere_banque','dernier_pays')
   or char_length(v_answer)<3 or octet_length(v_answer)>64))
 or p_photo_base64 is null or char_length(p_photo_base64)>2796204 then return null; end if;
 if jsonb_typeof(p_preferences) is distinct from 'object' or p_preferences-array['missions','days','periods','on_call','area','mobility_interest','address','license_years'] <> '{}'::jsonb or jsonb_typeof(p_preferences->'on_call') is distinct from 'boolean' or jsonb_typeof(p_preferences->'mobility_interest') is distinct from 'boolean' or jsonb_typeof(p_preferences->'area') is distinct from 'string' or char_length(btrim(p_preferences->>'area')) not between 2 and 160 then return null; end if;
 -- Older clients and drafts may omit the value. A submitted value must be an integer.
 if p_preferences ? 'license_years' and (
   jsonb_typeof(p_preferences->'license_years') is distinct from 'number'
   or coalesce(p_preferences->>'license_years','') !~ '^(0|[1-9][0-9]?)$'
 ) then return null; end if;
 if jsonb_typeof(p_preferences->'address') is distinct from 'object' then return null; end if;
 if (p_preferences->'address')-array['street','city','postal_code'] <> '{}'::jsonb then return null; end if;
 if jsonb_typeof(p_preferences->'address'->'street') is distinct from 'string' or char_length(btrim(p_preferences->'address'->>'street')) not between 2 and 160
 or jsonb_typeof(p_preferences->'address'->'city') is distinct from 'string' or char_length(btrim(p_preferences->'address'->>'city')) not between 2 and 100
 or jsonb_typeof(p_preferences->'address'->'postal_code') is distinct from 'string' or char_length(btrim(p_preferences->'address'->>'postal_code')) not between 2 and 12 then return null; end if;
 foreach k in array array['missions','days','periods'] loop
   v_items:=p_preferences->k;
   if jsonb_typeof(v_items) is distinct from 'array' then return null; end if;
   v_allowed:=case k when 'missions' then array['with_customer','vehicle_only']
    when 'days' then array['mon','tue','wed','thu','fri','sat','sun'] else array['morning','afternoon','evening','night'] end;
   if jsonb_array_length(v_items) not between 1 and cardinality(v_allowed) then return null; end if;
   if exists(select 1 from jsonb_array_elements(v_items) i where jsonb_typeof(i) <> 'string') then return null; end if;
   select array_agg(value order by ordinal) into v_choices from jsonb_array_elements_text(v_items) with ordinality as i(value,ordinal);
   if not (v_choices<@v_allowed) or cardinality(v_choices)<>(select count(distinct value) from unnest(v_choices) as u(value)) then return null; end if;
 end loop;

 select * into v_existing from public.ovr_driver_signup_drafts d where d.email=v_email;
 if found and v_existing.invitation_digest=v_digest and v_existing.expires_at>now() then
   if v_existing.attempts>=5 or v_existing.created_at>now()-interval '2 minutes' then return null; end if;
   v_attempt:=v_existing.attempts+1;
 end if;
 begin v_jpg:=decode(p_photo_base64,'base64');
 exception when invalid_parameter_value or invalid_text_representation then return null;
 end;
 if octet_length(v_jpg) not between 4 and 2097152
 or substring(v_jpg from 1 for 3)<>decode('ffd8ff','hex')
 or substring(v_jpg from octet_length(v_jpg)-1 for 2)<>decode('ffd9','hex') then return null; end if;
 v_claim:=encode(extensions.gen_random_bytes(24),'hex');
 perform public.ovr_driver_purge_signup_drafts();
 insert into public.ovr_driver_signup_drafts(email,invitation_digest,claim_digest,expires_at,created_at,attempts,first_name,last_name,preferences,question_id,answer_hash,photo_jpg)
 values (v_email,v_digest,extensions.digest(v_claim,'sha256'),least(v_until,now()+interval '48 hours'),now(),v_attempt,
 btrim(p_first_name),btrim(p_last_name),p_preferences,v_question,case when v_question is not null then extensions.crypt(v_answer,extensions.gen_salt('bf',10)) end,v_jpg)
 on conflict(email) do update set invitation_digest=excluded.invitation_digest,claim_digest=excluded.claim_digest,
 expires_at=excluded.expires_at,created_at=excluded.created_at,attempts=excluded.attempts,first_name=excluded.first_name,last_name=excluded.last_name,
 preferences=excluded.preferences,question_id=excluded.question_id,answer_hash=excluded.answer_hash,photo_jpg=excluded.photo_jpg;
 return v_claim;
end $function$;

CREATE OR REPLACE FUNCTION public.ovr_driver_finalize_signup_draft()
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid:=auth.uid(); v_email text; v_d public.ovr_driver_signup_drafts%rowtype;
begin
 if v_id is null then return false; end if;
 v_email:=public.ovr_driver_own_signup_draft_email();
 if v_email is null then return false; end if;
 select d.* into v_d from public.ovr_driver_signup_drafts d where d.email=v_email and d.expires_at>now() for update;
 if not found or v_email is distinct from public.ovr_driver_own_signup_draft_email() then return false; end if;
 if not exists (
   select 1 from storage.objects o where o.bucket_id='ovr-driver-portraits' and o.name=v_id::text||'/portrait.jpg'
     and o.owner_id=v_id::text and o.metadata->>'mimetype'='image/jpeg' and o.metadata->>'size' ~ '^[0-9]{1,8}$'
     and (o.metadata->>'size')::integer between 1 and 2097152) then return false; end if;
 update public.ovr_driver_invitations set claimed_at=now() where email=v_email and digest=v_d.invitation_digest
 and claimed_at is null and expires_at>now();
 if not found then return false; end if;
 insert into public.ovr_driver_profiles(user_id,first_name,last_name,state,photo_status,onboarding_preferences)
 values(v_id,v_d.first_name,v_d.last_name,'pending','pending',v_d.preferences);
 if v_d.question_id is not null then
   insert into public.ovr_driver_secret_answers(user_id,question_id,answer_hash)
   values(v_id,v_d.question_id,v_d.answer_hash);
 end if;
 -- Do not write an unlocked secret session; require the driver to answer upon login.
 delete from public.ovr_driver_signup_drafts where email=v_email;
 return true;
end $function$;


-- A linked customer can submit a chauffeur dossier without choosing a question.
-- Only a confirmed account and that account's valid, redeemed invitation qualify.
create function public.ovr_driver_secret_skip_signup(p_invitation_code text)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_id uuid:=auth.uid(); v_session uuid:=public.ovr_driver_current_session(); v_email text;
begin
 if v_id is null or v_session is null then return false; end if;
 select lower(email) into v_email from auth.users where id=v_id and email_confirmed_at is not null for update;
 if not found or v_email is null then return false; end if;
 if exists(select 1 from public.ovr_driver_profiles where user_id=v_id)
 or exists(select 1 from public.ovr_driver_secret_answers where user_id=v_id)
 or not coalesce(public.ovr_driver_invite_check(v_email,p_invitation_code),false) then return false; end if;
 insert into public.ovr_driver_secret_sessions(session_id,user_id,verified_until)
 values(v_session,v_id,now()+interval '10 minutes')
 on conflict(session_id) do update set verified_until=excluded.verified_until;
 return true;
end
$$;

-- Never remove an already configured question from an unverified session.
create function public.ovr_driver_secret_disable()
returns boolean language plpgsql security definer set search_path='' as $$
declare v_id uuid:=auth.uid(); v_session uuid:=public.ovr_driver_current_session();
begin
 if v_id is null or v_session is null then return false; end if;
 perform 1 from auth.users where id=v_id and email_confirmed_at is not null for update;
 if not found
 or not exists(select 1 from public.ovr_driver_profiles where user_id=v_id and state in ('active','pending'))
 or not exists(select 1 from public.ovr_driver_secret_sessions where session_id=v_session and user_id=v_id and verified_until>now())
 then return false; end if;
 delete from public.ovr_driver_secret_answers where user_id=v_id;
 if not found then return false; end if;
 delete from public.ovr_driver_secret_sessions where user_id=v_id;
 return true;
end
$$;
revoke all on function public.ovr_driver_secret_skip_signup(text),public.ovr_driver_secret_disable() from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_secret_skip_signup(text),public.ovr_driver_secret_disable() to authenticated;

commit;
