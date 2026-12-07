-- Notify OVR immediately after Auth signup, including while email confirmation is pending.
-- Apply after 202612050001_ovr_account_system.sql.
-- Existing triggers with these names are preserved only when they already call
-- the expected OVR function; unexpected definitions stop the migration safely.

create or replace function public.notify_ovr_account_registration()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  metadata jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  selected_account_type text := metadata->>'account_type';
begin
  if selected_account_type is null
     or selected_account_type not in ('customer', 'professional')
     or coalesce(metadata->>'terms_accepted', 'false') <> 'true'
     or coalesce(metadata->>'privacy_accepted', 'false') <> 'true' then
    return new;
  end if;

  insert into public.admin_notifications (notification_type, user_id, account_type, payload)
  values (
    'account_registration', new.id, selected_account_type,
    jsonb_build_object(
      'email', coalesce(new.email, ''),
      'first_name', metadata->>'first_name',
      'last_name', metadata->>'last_name',
      'phone', metadata->>'phone',
      'business_name', metadata->>'business_name',
      'siret', metadata->>'siret',
      'business_phone', coalesce(metadata->>'business_phone', metadata->>'phone'),
      'business_address', metadata->>'address',
      'registered_at', new.created_at
    )
  );
  return new;
end;
$$;

revoke all on function public.notify_ovr_account_registration() from public, anon, authenticated;
do $$
begin
  if exists (
    select 1 from pg_trigger
    where tgrelid = 'auth.users'::regclass
      and tgname = 'on_auth_user_registration_notification_ovr'
      and not tgisinternal
      and (tgfoid <> 'public.notify_ovr_account_registration()'::regprocedure
           or tgtype <> 5 or tgenabled <> 'O')
  ) then
    raise exception 'An OVR registration notification trigger with a different function already exists.';
  elsif not exists (
    select 1 from pg_trigger
    where tgrelid = 'auth.users'::regclass
      and tgname = 'on_auth_user_registration_notification_ovr'
      and not tgisinternal
  ) then
    execute 'create trigger on_auth_user_registration_notification_ovr after insert on auth.users for each row execute function public.notify_ovr_account_registration()';
  end if;
end;
$$;

-- The Auth trigger records the signup immediately. Suppress the later duplicate
-- inserted by complete_ovr_registration; OAuth signups still get their first row there.
create or replace function public.dedupe_ovr_account_registration_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.notification_type = 'account_registration'
     and new.user_id is not null
     and exists (
       select 1
       from public.admin_notifications existing
       where existing.user_id = new.user_id
         and existing.notification_type = 'account_registration'
     ) then
    return null;
  end if;
  return new;
end;
$$;

revoke all on function public.dedupe_ovr_account_registration_notification() from public, anon, authenticated;
do $$
begin
  if exists (
    select 1 from pg_trigger
    where tgrelid = 'public.admin_notifications'::regclass
      and tgname = 'dedupe_ovr_account_registration_notification'
      and not tgisinternal
      and (tgfoid <> 'public.dedupe_ovr_account_registration_notification()'::regprocedure
           or tgtype <> 7 or tgenabled <> 'O')
  ) then
    raise exception 'An OVR notification deduplication trigger with a different function already exists.';
  elsif not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.admin_notifications'::regclass
      and tgname = 'dedupe_ovr_account_registration_notification'
      and not tgisinternal
  ) then
    execute 'create trigger dedupe_ovr_account_registration_notification before insert on public.admin_notifications for each row execute function public.dedupe_ovr_account_registration_notification()';
  end if;
end;
$$;
