begin;
create table public.ovr_driver_invitations (
 email text primary key check (char_length(email) between 3 and 254),
 digest bytea not null unique,
 expires_at timestamptz not null,
 claimed_at timestamptz
);
alter table public.ovr_driver_invitations enable row level security;
revoke all on public.ovr_driver_invitations from public, anon, authenticated;
alter table public.ovr_driver_profiles add column last_name text check (char_length(btrim(last_name)) between 1 and 80);
create function public.ovr_driver_invite(p_email text) returns text
language plpgsql security definer set search_path = '' as $$
declare v_email text := lower(btrim(p_email)); v_code text := encode(extensions.gen_random_bytes(16),'hex');
begin
 if not coalesce(public.is_ovr_admin(),false) then raise exception 'Accès administrateur requis' using errcode='42501'; end if;
 if v_email is null or char_length(v_email)>254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Adresse e-mail invalide'; end if;
 if exists(select 1 from public.ovr_driver_profiles p join auth.users u on u.id=p.user_id where lower(u.email)=v_email) then raise exception 'Un profil chauffeur existe déjà pour cette adresse'; end if;
 insert into public.ovr_driver_invitations(email,digest,expires_at) values(v_email,extensions.digest(v_code,'sha256'),now()+interval '7 days')
 on conflict(email) do update set digest=excluded.digest,expires_at=excluded.expires_at,claimed_at=null;
 return upper(v_code);
end $$;
create function public.ovr_driver_invite_check(p_email text,p_code text) returns boolean
language sql stable security definer set search_path = '' as $$
 select case when p_code ~ '^[0-9A-Fa-f]{32}$' and char_length(p_email)<=254 then exists (
 select 1 from public.ovr_driver_invitations i where i.email=lower(btrim(p_email))
 and i.digest=extensions.digest(lower(p_code),'sha256') and i.claimed_at is null and i.expires_at>now()
 ) else false end;
$$;
create function public.ovr_driver_profile_activate(p_code text,p_first_name text,p_last_name text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_id uuid:=auth.uid(); v_email text; v_claimed text;
begin
 if v_id is null or p_code is null or p_code !~ '^[0-9A-Fa-f]{32}$' then return false; end if;
 if p_first_name is null or p_last_name is null or char_length(btrim(p_first_name)) not between 1 and 80 or char_length(btrim(p_last_name)) not between 1 and 80 then return false; end if;
 select lower(u.email) into v_email from auth.users u where u.id=v_id and u.email_confirmed_at is not null;
 if not found or v_email is null then return false; end if;
 update public.ovr_driver_invitations set claimed_at=now() where email=v_email
 and digest=extensions.digest(lower(p_code),'sha256') and claimed_at is null and expires_at>now() returning email into v_claimed;
 if not found then return false; end if;
 insert into public.ovr_driver_profiles(user_id,first_name,last_name,state) values(v_id,btrim(p_first_name),btrim(p_last_name),'active');
 return true;
end $$;
revoke all on function public.ovr_driver_invite(text),public.ovr_driver_invite_check(text,text),public.ovr_driver_profile_activate(text,text,text) from public,anon,authenticated;
grant execute on function public.ovr_driver_invite(text), public.ovr_driver_profile_activate(text,text,text) to authenticated;
grant execute on function public.ovr_driver_invite_check(text,text) to anon,authenticated;
commit;