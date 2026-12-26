begin;
-- Return aggregate counters only. Do not fetch, change or expose underlying customer records.
create function public.ovr_admin_universe_overview(p_universe text)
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
  from public.ovr_driver_profiles;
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
revoke all on function public.ovr_admin_universe_overview(text) from public,anon;
grant execute on function public.ovr_admin_universe_overview(text) to authenticated;
notify pgrst,'reload schema';
commit;
