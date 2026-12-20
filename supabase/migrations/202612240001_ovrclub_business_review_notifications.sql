-- Audited OVR Club business review actions and persistent company notifications.
-- Adds new tables and RPCs only; existing business and booking records are retained.

create table if not exists public.business_status_history (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete restrict,
  previous_status text not null,
  action text not null check (action in ('pending','approved','rejected','suspended','needs_information')),
  reason text not null default '',
  admin_id uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);
create index if not exists business_status_history_business_created_idx
  on public.business_status_history (business_id, created_at desc);

create table if not exists public.professional_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  business_id uuid references public.businesses(id) on delete cascade,
  notification_type text not null,
  title text not null,
  body text not null,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists professional_notifications_unread_idx
  on public.professional_notifications (user_id, created_at desc) where read_at is null;

alter table public.business_status_history enable row level security;
alter table public.professional_notifications enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='business_status_history' and policyname='business status history admin read') then
    execute $p$create policy "business status history admin read" on public.business_status_history
      for select to authenticated using ((select public.is_ovr_admin()))$p$;
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='professional_notifications' and policyname='professional notifications owner read') then
    execute $p$create policy "professional notifications owner read" on public.professional_notifications
      for select to authenticated using (
        user_id = (select auth.uid()) and exists(select 1 from public.user_roles r where r.user_id=(select auth.uid()) and r.role='professional')
        and (select public.ovr_professional_aal_satisfied())
      )$p$;
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='professional_notifications' and policyname='professional notifications owner read-state update') then
    execute $p$create policy "professional notifications owner read-state update" on public.professional_notifications
      for update to authenticated using (
        user_id = (select auth.uid()) and exists(select 1 from public.user_roles r where r.user_id=(select auth.uid()) and r.role='professional')
        and (select public.ovr_professional_aal_satisfied())
      ) with check (
        user_id = (select auth.uid()) and exists(select 1 from public.user_roles r where r.user_id=(select auth.uid()) and r.role='professional')
        and (select public.ovr_professional_aal_satisfied())
      )$p$;
  end if;
end $$;

revoke all on public.business_status_history, public.professional_notifications from anon, authenticated;
grant select on public.business_status_history, public.professional_notifications to authenticated;
grant update (read_at) on public.professional_notifications to authenticated;

create or replace function public.admin_review_business(
  target_business_id uuid,
  requested_action text,
  decision_reason text default ''
)
returns public.businesses
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  reviewed public.businesses;
  old_status text;
  reason_text text := trim(coalesce(decision_reason, ''));
  notice_title text;
  notice_body text;
begin
  if actor is null or not public.is_ovr_admin() then
    raise exception 'Administrator access required.' using errcode = '42501';
  end if;
  if requested_action not in ('pending','approved','rejected','suspended','needs_information') then
    raise exception 'Invalid business review action.' using errcode = '22023';
  end if;
  if requested_action in ('rejected','suspended','needs_information') and length(reason_text) < 3 then
    raise exception 'A reason is required for this business review action.' using errcode = '22023';
  end if;
  select b.* into reviewed from public.businesses b where b.id = target_business_id for update;
  if not found then raise exception 'Business not found.' using errcode = 'P0002'; end if;
  old_status := reviewed.status;
  if requested_action <> 'needs_information' then
    update public.businesses set status = requested_action, updated_at = now()
    where id = target_business_id returning * into reviewed;
  end if;

  insert into public.business_status_history(business_id, previous_status, action, reason, admin_id)
  values (target_business_id, old_status, requested_action, reason_text, actor);

  if requested_action = 'approved' then
    notice_title := 'Votre compte OVR Club est validé';
    notice_body := 'Votre entreprise est validée. Les fonctionnalités professionnelles autorisées sont désormais accessibles dans OVR Club.';
  elsif requested_action = 'rejected' then
    notice_title := 'Mise à jour de votre dossier OVR Club';
    notice_body := 'Votre compte professionnel n’a pas été validé. Motif communiqué par OVR : ' || reason_text;
  elsif requested_action = 'suspended' then
    notice_title := 'Votre compte OVR Club est suspendu';
    notice_body := 'L’accès aux fonctionnalités professionnelles est suspendu. Motif communiqué par OVR : ' || reason_text;
  elsif requested_action = 'needs_information' then
    notice_title := 'Informations complémentaires requises';
    notice_body := 'OVR a besoin d’informations complémentaires pour étudier votre dossier : ' || reason_text;
  else
    notice_title := 'Le statut de votre compte OVR Club a été mis à jour';
    notice_body := 'Votre dossier professionnel est de nouveau en attente de validation par OVR.';
  end if;

  insert into public.professional_notifications(user_id, business_id, notification_type, title, body, metadata)
  values (reviewed.owner_id, reviewed.id, 'business_review', notice_title, notice_body,
          jsonb_build_object('action', requested_action, 'previous_status', old_status));
  return reviewed;
end;
$$;

-- Keep the existing RPC safe for any older deployed admin client.
create or replace function public.admin_set_business_status(target_business_id uuid, new_status text)
returns public.businesses language plpgsql security definer set search_path = '' as $$
begin
  return public.admin_review_business(target_business_id, new_status, '');
end;
$$;

revoke all on function public.admin_review_business(uuid,text,text) from public, anon;
revoke all on function public.admin_set_business_status(uuid,text) from public, anon;
grant execute on function public.admin_review_business(uuid,text,text) to authenticated;
grant execute on function public.admin_set_business_status(uuid,text) to authenticated;

do $$ begin
  if exists (select 1 from pg_publication where pubname='supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='professional_notifications') then
    execute 'alter publication supabase_realtime add table public.professional_notifications';
  end if;
end $$;
