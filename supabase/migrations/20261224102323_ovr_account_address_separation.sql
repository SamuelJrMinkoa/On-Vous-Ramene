begin;
create schema ovr_account_policy;
revoke all on schema ovr_account_policy from public, anon, authenticated, service_role;

create function ovr_account_policy.lock_identity_address(p_user_id uuid) returns void
language plpgsql set search_path='' as $$
declare address_key text;
begin
 select lower(btrim(u.email)) into address_key from auth.users u where u.id=p_user_id;
 if address_key is not null and address_key<>'' then
   perform pg_advisory_xact_lock(hashtextextended('ovr-account-address:'||address_key,0));
 end if;
end $$;

create function ovr_account_policy.club_address_occupied(p_user_id uuid) returns boolean
language sql stable set search_path='' as $$
 select
  -- Grandfather an established Club account without rewriting its data.
  not exists(select 1 from public.user_roles r join public.businesses b on b.owner_id=r.user_id
             where r.user_id=p_user_id and r.role='professional')
  and exists(
    select 1
    from auth.users requested join auth.users known
      on known.id=requested.id or (
        nullif(lower(btrim(requested.email)),'') is not null and lower(btrim(known.email))=lower(btrim(requested.email))
      )
    where requested.id=p_user_id
      and (exists(select 1 from public.user_roles r where r.user_id=known.id and r.role='customer')
        or exists(select 1 from public.ovr_driver_profiles d where d.user_id=known.id))
  );
$$;

create function ovr_account_policy.check_role_creation() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and old.user_id=new.user_id and old.role=new.role then return new; end if;
 if new.role in ('customer','professional') then perform ovr_account_policy.lock_identity_address(new.user_id); end if;
 if new.role='professional' and ovr_account_policy.club_address_occupied(new.user_id) then
   raise exception 'Cette adresse mail est déjà utilisée' using errcode='P0001', detail='OVR_CLUB_EMAIL_IN_USE';
 end if;
 return new;
end $$;

create function ovr_account_policy.check_club_record_creation() returns trigger
language plpgsql security definer set search_path='' as $$
declare uid uuid;
begin
 if tg_table_name='businesses' then
   uid:=new.owner_id;
   if tg_op='UPDATE' and old.owner_id=new.owner_id then return new; end if;
 else
   uid:=new.user_id;
   if tg_op='UPDATE' and old.user_id=new.user_id then return new; end if;
 end if;
 perform ovr_account_policy.lock_identity_address(uid);
 if ovr_account_policy.club_address_occupied(uid) then
   raise exception 'Cette adresse mail est déjà utilisée' using errcode='P0001', detail='OVR_CLUB_EMAIL_IN_USE';
 end if;
 return new;
end $$;

create function ovr_account_policy.lock_driver_profile_creation() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 perform ovr_account_policy.lock_identity_address(new.user_id);
 return new;
end $$;

create trigger ovr_address_guard_new_role before insert or update of user_id,role on public.user_roles
for each row execute function ovr_account_policy.check_role_creation();
create trigger ovr_address_guard_new_company before insert or update of owner_id on public.businesses
for each row execute function ovr_account_policy.check_club_record_creation();
create trigger ovr_address_guard_new_club_record before insert or update of user_id on public.professional_onboarding
for each row execute function ovr_account_policy.check_club_record_creation();
create trigger ovr_address_lock_new_driver before insert on public.ovr_driver_profiles
for each row execute function ovr_account_policy.lock_driver_profile_creation();

create function public.ovr_myovr_profile_self_for_driver() returns boolean language sql stable security definer set search_path='' as $$
 select exists (select 1 from auth.users u join public.user_roles r on r.user_id=u.id
                where u.id=auth.uid() and u.email_confirmed_at is not null and r.role='customer');
$$;

create function public.ovr_club_registration_address_blocked_self() returns boolean
language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=auth.uid();
begin
 if uid is null or not exists(select 1 from auth.users u where u.id=uid and u.email_confirmed_at is not null) then
   raise exception 'Adresse vérifiée requise.' using errcode='42501';
 end if;
 return ovr_account_policy.club_address_occupied(uid);
end $$;

revoke all on all functions in schema ovr_account_policy from public,anon,authenticated,service_role;
revoke all on function public.ovr_myovr_profile_self_for_driver(),public.ovr_club_registration_address_blocked_self() from public,anon,authenticated,service_role;
grant execute on function public.ovr_myovr_profile_self_for_driver(),public.ovr_club_registration_address_blocked_self() to authenticated;
commit;
