begin;

-- Keep the old RPC harmless for stale clients, and revoke executable privileges.
create or replace function public.ovr_driver_secret_disable()
returns boolean language sql security definer set search_path='' as $fn$
 select false;
$fn$;
revoke all on function public.ovr_driver_secret_disable() from public,anon,authenticated,service_role;

create function public.ovr_driver_secret_change(
 p_current_answer text,p_question_id text,p_new_answer text,p_confirm_answer text
) returns text language plpgsql security definer set search_path='' as $fn$
declare
 actor uuid:=auth.uid();
 session_id_now uuid:=public.ovr_driver_current_session();
 current_secret public.ovr_driver_secret_answers%rowtype;
begin
 if actor is null or session_id_now is null then return 'not_allowed';end if;
 -- Preserve lock order used by enrollment. Require a verified driver's current session.
 perform 1 from auth.users u where u.id=actor and u.email_confirmed_at is not null
   and (u.banned_until is null or u.banned_until<=now()) for update;
 if not found or not exists(select 1 from public.ovr_driver_profiles d where d.user_id=actor
   and d.state in ('active','pending') and d.archived_at is null) then return 'not_allowed';end if;
 select * into current_secret from public.ovr_driver_secret_answers a where a.user_id=actor for update;
 if not found or not exists(select 1 from public.ovr_driver_secret_sessions s where s.session_id=session_id_now
 and s.user_id=actor and s.verified_until>now()) then return 'not_allowed';end if;

 -- Same validation policy/allowlist as current enrollment. New answers are compared after trimming.
 if p_question_id is null or p_question_id not in ('premier_amour','animal','equipe','pays','film','voiture',
 'phrase_film','phrase_aventure','phrase_devise','phrase_cafe','phrase_carnet','phrase_cle',
 'pref_equipe','nom_jeune_fille_mere','premiere_banque','dernier_pays')
 or p_new_answer is null or p_confirm_answer is null
 or char_length(btrim(p_new_answer))<3 or octet_length(btrim(p_new_answer))>64
 or btrim(p_new_answer) is distinct from btrim(p_confirm_answer) then return 'invalid_new';end if;
 -- Wrong current answers share the lockout counter with ordinary secret-question verification.
 if current_secret.locked_until>now() then return 'try_later';end if;
 if current_secret.locked_until is not null then
   update public.ovr_driver_secret_answers set attempts=0,locked_until=null where user_id=actor;
   current_secret.attempts:=0;
 end if;
 if p_current_answer is null or octet_length(btrim(p_current_answer)) not between 3 and 64
 or extensions.crypt(btrim(p_current_answer),current_secret.answer_hash) is distinct from current_secret.answer_hash then
   update public.ovr_driver_secret_answers set attempts=current_secret.attempts+1,
     locked_until=case when current_secret.attempts>=4 then now()+interval '15 minutes' else null end where user_id=actor;
   return case when current_secret.attempts>=4 then 'try_later' else 'invalid_current' end;
 end if;

 -- Rotate the bcrypt hash; no plaintext is persisted, and no secret question is removed.
 update public.ovr_driver_secret_answers set question_id=p_question_id,
   answer_hash=extensions.crypt(btrim(p_new_answer),extensions.gen_salt('bf',10)),
   attempts=0,locked_until=null where user_id=actor;
 -- Invalidate any outstanding pre-change recovery token but retain its rate-limit counters.
 update private.ovr_driver_secret_recovery set digest=null,expires_at=null where user_id=actor;
 -- Other sessions must satisfy the new question or request a new email recovery code.
 delete from public.ovr_driver_secret_sessions where user_id=actor;
 insert into public.ovr_driver_secret_sessions(session_id,user_id,verified_until)
 values(session_id_now,actor,now()+interval '1 hour');
 return 'changed';
end $fn$;
revoke all on function public.ovr_driver_secret_change(text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_secret_change(text,text,text,text) to authenticated;
commit;
notify pgrst,'reload schema';
