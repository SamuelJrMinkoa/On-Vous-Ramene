begin;
-- Retire only the chauffeur role. Keep auth, shared profiles, payments, assignments,
-- portraits and documents intact. Archived chauffeurs are still available to historical joins.
alter table public.ovr_driver_profiles add column archived_at timestamptz;
alter table public.ovr_driver_profiles
  add constraint ovr_driver_archived_is_inactive check(archived_at is null or state = 'suspended');
create table public.ovr_driver_admin_state_audit (
 id uuid primary key default gen_random_uuid(),
 actor_user_id uuid not null,
 driver_user_id uuid not null,
 action text not null check(action in ('suspend','reactivate','archive')),
 old_state text not null,
 new_state text not null,
 occurred_at timestamptz not null default clock_timestamp()
);
alter table public.ovr_driver_admin_state_audit enable row level security;
revoke all on public.ovr_driver_admin_state_audit from public,anon,authenticated,service_role;

create function public.ovr_driver_admin_change_state(p_user_id uuid,p_action text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); d public.ovr_driver_profiles%rowtype; target_state text;
begin
 if actor is null or not coalesce(public.is_ovr_admin(),false) then
  raise exception 'Accès administrateur requis' using errcode='42501';
 end if;
 if p_user_id is null or p_action is null or p_action not in ('suspend','reactivate','archive') then
  raise exception 'Action chauffeur invalide' using errcode='22023';
 end if;
 -- Acceptance and admin assignment acquire the same profile row FOR SHARE.
 -- No booking row lock here: dispatch locks its booking before it tries the profile.
 select * into d from public.ovr_driver_profiles where user_id=p_user_id for update;
 if not found or d.archived_at is not null
    or (p_action='suspend' and (d.state<>'active' or d.photo_status is distinct from 'approved'))
    or (p_action='reactivate' and (d.state<>'suspended' or d.photo_status is distinct from 'approved')) then
   return jsonb_build_object('user_id',p_user_id,'state','unavailable');
 end if;
 if p_action in ('suspend','archive') and exists (
  select 1 from ovr_driver_dispatch.responses r
  join public.customer_bookings b on b.id=r.booking_id
  where r.driver_id=p_user_id and r.decision='accepted'
   and (b.status='in_progress' or (b.status in ('pending_validation','under_review','accepted')
    and (b.pickup_at is null or b.pickup_at>clock_timestamp())))
 ) then
  return jsonb_build_object('user_id',p_user_id,'state','has_assignment');
 end if;
 target_state:=case when p_action='reactivate' then 'active' else 'suspended' end;
 update public.ovr_driver_profiles set state=target_state,
  archived_at=case when p_action='archive' then clock_timestamp() else null end
 where user_id=p_user_id;
 insert into public.ovr_driver_admin_state_audit(actor_user_id,driver_user_id,action,old_state,new_state)
 values(actor,p_user_id,p_action,d.state,target_state);
 return jsonb_build_object('user_id',p_user_id,'state',case when p_action='archive' then 'archived' else target_state end);
end $$;
revoke all on function public.ovr_driver_admin_change_state(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_admin_change_state(uuid,text) to authenticated;
create or replace function public.ovr_driver_admin_profile_list() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not coalesce(public.is_ovr_admin(),false) then raise exception 'Accès administrateur requis' using errcode='42501'; end if;
 return coalesce((select jsonb_agg(to_jsonb(d)) from (
   select p.user_id,p.first_name,p.last_name,u.email,p.state,p.photo_status,p.photo_reason,p.created_at,p.onboarding_preferences
   from public.ovr_driver_profiles p join auth.users u on u.id=p.user_id
   where p.archived_at is null
   order by (p.photo_status='pending') desc nulls last,p.created_at desc limit 250
 ) d),'[]'::jsonb);
end $$;

create or replace function public.ovr_admin_universe_overview(p_universe text)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare accounts jsonb; activity jsonb; followups jsonb; scope_name text;
begin
 if auth.uid() is null or not coalesce(public.is_ovr_admin(),false) then
  raise exception 'Administrator access required.' using errcode='42501';
 end if;
 if p_universe='myovr' then
  scope_name:='personal';
  select jsonb_build_object('total',count(*),'active',count(*) filter (where p.account_status='active'),
    'suspended',count(*) filter (where p.account_status='suspended')) into accounts
  from public.profiles p where exists(select 1 from public.user_roles r where r.user_id=p.id and r.role='customer');
  select jsonb_build_object('total',count(*),'ongoing',count(*) filter (where status in ('pending_validation','under_review','accepted','in_progress')),
    'completed',count(*) filter (where status='completed'),'closed_other',count(*) filter (where status in ('refused','cancelled'))) into activity
  from public.customer_bookings;
 elsif p_universe='club' then
  scope_name:='professional';
  select jsonb_build_object('total',count(*),'active',count(*) filter (where b.status='approved' and p.account_status='active'),
    'suspended',count(*) filter (where b.status='suspended' or p.account_status='suspended'),
    'pending',count(*) filter (where b.status in ('pending','needs_information') and p.account_status='active')) into accounts
  from public.businesses b join public.profiles p on p.id=b.owner_id
  where exists(select 1 from public.user_roles r where r.user_id=b.owner_id and r.role='professional');
  select jsonb_build_object('total',count(*),'ongoing',count(*) filter (where status in ('submitted','under_review')),
    'completed',count(*) filter (where status='accepted'),'closed_other',count(*) filter (where status in ('declined','cancelled'))) into activity
  from public.event_requests where status<>'draft';
 elsif p_universe='drivers' then
  scope_name:='driver';
  select jsonb_build_object('total',count(*),'active',count(*) filter (where state='active'),
    'suspended',count(*) filter (where state='suspended'),'pending',count(*) filter (where state='pending')) into accounts
  from public.ovr_driver_profiles where archived_at is null;
  select jsonb_build_object('total',count(*),'ongoing',count(*) filter (where b.status in ('pending_validation','under_review','accepted','in_progress')),
    'completed',count(*) filter (where b.status='completed'),'closed_other',count(*) filter (where b.status in ('refused','cancelled'))) into activity
  from public.customer_bookings b where exists (
    select 1 from ovr_driver_dispatch.responses d where d.booking_id=b.id and d.decision='accepted');
 else raise exception 'Unknown universe.' using errcode='22023';
 end if;
 select jsonb_build_object('total',count(*),'ongoing',count(*) filter (where status='requested'),
  'submitted',count(*) filter (where status='submitted'),'cancelled',count(*) filter (where status='cancelled')) into followups
 from public.ovr_followup_requests where scope=scope_name;
 return jsonb_build_object('accounts',accounts,'activity',activity,'followups',followups);
end;
$$;
notify pgrst,'reload schema';
commit;
