-- Apply after the new browser flow is deployed; old drafts previously filed
-- keep their email-confirmation path because finalization is left unchanged.
begin;
create or replace function public.ovr_driver_invite_check(p_email text,p_code text) returns boolean
language sql stable security definer set search_path = '' as $$
 select case when p_code ~ '^[0-9A-Fa-f]{32}$' and char_length(p_email)<=254 then exists (
 select 1 from public.ovr_driver_invitations i where i.email=lower(btrim(p_email))
 and i.digest=extensions.digest(lower(p_code),'sha256') and i.redeemed_at is not null and i.claimed_at is null and i.expires_at>now()
 ) else false end;
$$;

create or replace function public.ovr_driver_stage_signup(p_email text,p_code text,p_first_name text,p_last_name text,
p_preferences jsonb,p_question_id text,p_answer text,p_photo_base64 text) returns text
language plpgsql security definer set search_path='' as $$
declare v_email text:=lower(btrim(p_email)); v_digest bytea; v_until timestamptz; v_jpg bytea;
 v_claim text; v_existing public.ovr_driver_signup_drafts%rowtype; v_attempt integer:=1;
 k text; v_items jsonb; v_choices text[]; v_allowed text[];
begin
 if v_email is null or char_length(v_email)>254 or p_code is null or p_code !~ '^[0-9A-Fa-f]{32}$' then return null; end if;
 select i.digest,i.expires_at into v_digest,v_until from public.ovr_driver_invitations i
  where i.email=v_email and i.digest=extensions.digest(lower(p_code),'sha256') and i.redeemed_at is not null and i.claimed_at is null and i.expires_at>now() for update;
 if not found or exists(select 1 from auth.users u where lower(u.email)=v_email) then return null; end if;
 if p_first_name is null or p_last_name is null or char_length(btrim(p_first_name)) not between 1 and 80
 or char_length(btrim(p_last_name)) not between 1 and 80 or p_question_id is null
 or p_question_id not in ('premier_amour','animal','equipe','pays','film','voiture','phrase_film','phrase_aventure','phrase_devise','phrase_cafe','phrase_carnet','phrase_cle')
 or p_answer is null or octet_length(btrim(p_answer)) not between 12 and 64
 or p_photo_base64 is null or char_length(p_photo_base64)>2796204 then return null; end if;
 if jsonb_typeof(p_preferences) is distinct from 'object' or p_preferences-array['missions','days','periods','on_call','area','mobility_interest','address'] <> '{}'::jsonb or jsonb_typeof(p_preferences->'on_call') is distinct from 'boolean' or jsonb_typeof(p_preferences->'mobility_interest') is distinct from 'boolean' or jsonb_typeof(p_preferences->'area') is distinct from 'string' or char_length(btrim(p_preferences->>'area')) not between 2 and 160 then return null; end if;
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
 btrim(p_first_name),btrim(p_last_name),p_preferences,p_question_id,extensions.crypt(btrim(p_answer),extensions.gen_salt('bf',10)),v_jpg)
 on conflict(email) do update set invitation_digest=excluded.invitation_digest,claim_digest=excluded.claim_digest,
 expires_at=excluded.expires_at,created_at=excluded.created_at,attempts=excluded.attempts,first_name=excluded.first_name,last_name=excluded.last_name,
 preferences=excluded.preferences,question_id=excluded.question_id,answer_hash=excluded.answer_hash,photo_jpg=excluded.photo_jpg;
 return v_claim;
end $$;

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
 and redeemed_at is not null and claimed_at is null and expires_at>now() returning email into v_claimed;
 if not found then return false; end if;
 insert into public.ovr_driver_profiles(user_id,first_name,last_name,state,photo_status)
 values(v_id,btrim(p_first_name),btrim(p_last_name),'pending','pending');
 return true;
end $$;
commit;
notify pgrst,'reload schema';
