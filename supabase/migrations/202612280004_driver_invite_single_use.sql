begin;
alter table public.ovr_driver_invitations add column redeemed_at timestamptz;

create or replace function public.ovr_driver_invite(p_email text) returns text
language plpgsql security definer set search_path='' as $fn$
declare v_email text := lower(btrim(p_email)); v_code text := encode(extensions.gen_random_bytes(16),'hex');
begin
 if not coalesce(public.is_ovr_admin(),false) then raise exception 'Accès administrateur requis' using errcode='42501'; end if;
 if v_email is null or char_length(v_email)>254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Adresse e-mail invalide'; end if;
 if exists(select 1 from public.ovr_driver_profiles p join auth.users u on u.id=p.user_id where lower(u.email)=v_email) then raise exception 'Un profil chauffeur existe déjà pour cette adresse'; end if;
 insert into public.ovr_driver_invitations(email,digest,expires_at) values(v_email,extensions.digest(v_code,'sha256'),now()+interval '7 days')
 on conflict(email) do update set digest=excluded.digest,expires_at=excluded.expires_at,claimed_at=null,redeemed_at=null;
 return upper(v_code);
end $fn$;

-- Atomically retire the emailed code once, even if the applicant does not finish.
-- A distinct CSPRNG proof continues only the accepted application, and the
-- existing final claim, verified-email and account protections remain intact.
create function public.ovr_driver_invite_redeem(p_email text,p_code text,p_proof text)
returns boolean language plpgsql security definer set search_path='' as $fn$
begin
 if p_email is null or char_length(p_email)>254 or p_code is null or p_code !~ '^[0-9A-Fa-f]{32}$'
 or p_proof is null or p_proof !~ '^[0-9a-f]{32}$' or p_proof=lower(p_code) then return false; end if;
 update public.ovr_driver_invitations
 set digest=extensions.digest(p_proof,'sha256'), redeemed_at=now()
 where email=lower(btrim(p_email)) and digest=extensions.digest(lower(p_code),'sha256')
 and redeemed_at is null and claimed_at is null and expires_at>now();
 return found;
end $fn$;
revoke all on function public.ovr_driver_invite_redeem(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_invite_redeem(text,text,text) to anon,authenticated;
commit;
notify pgrst,'reload schema';
