begin;
set local lock_timeout='5s';

-- Separate attention stream; do not touch global admin_notifications.read_at
-- or its existing notification center/email/payment behavior.
create table private.ovr_admin_attention_events(
 id uuid primary key default gen_random_uuid(),
 kind text not null check(kind in ('myovr_booking','club_request','myovr_signup','club_signup')),
 booking_id uuid references public.customer_bookings(id) on delete cascade,
 club_request_id uuid references public.event_requests(id) on delete cascade,
 account_user_id uuid references auth.users(id) on delete cascade,
 created_at timestamptz not null default now(),
 bootstrap boolean not null default false,
 check((kind='myovr_booking' and booking_id is not null and club_request_id is null and account_user_id is null)
  or (kind='club_request' and club_request_id is not null and booking_id is null and account_user_id is null)
  or (kind in ('myovr_signup','club_signup') and account_user_id is not null and booking_id is null and club_request_id is null))
);
create unique index ovr_admin_attention_booking_once on private.ovr_admin_attention_events(booking_id) where booking_id is not null;
create unique index ovr_admin_attention_club_once on private.ovr_admin_attention_events(club_request_id) where club_request_id is not null;
create unique index ovr_admin_attention_signup_once on private.ovr_admin_attention_events(account_user_id,kind) where account_user_id is not null;
create index ovr_admin_attention_recent on private.ovr_admin_attention_events(created_at desc,id);
create table private.ovr_admin_attention_ack(
 admin_id uuid not null references auth.users(id) on delete cascade,
 alert_id uuid not null references private.ovr_admin_attention_events(id) on delete cascade,
 acknowledged_at timestamptz not null default now(),
 primary key(admin_id,alert_id)
);
alter table private.ovr_admin_attention_events enable row level security;
alter table private.ovr_admin_attention_ack enable row level security;
revoke all on private.ovr_admin_attention_events,private.ovr_admin_attention_ack from public,anon,authenticated,service_role;

-- Wake-only Realtime signal: no customer/account identifier or payload.
create table public.ovr_admin_attention_signal(
 id boolean primary key default true check(id),
 revision bigint not null default 0
);
insert into public.ovr_admin_attention_signal(id) values(true);
alter table public.ovr_admin_attention_signal enable row level security;
revoke all on public.ovr_admin_attention_signal from public,anon,authenticated,service_role;
grant select on public.ovr_admin_attention_signal to authenticated;
create policy ovr_admin_attention_signal_admin_read on public.ovr_admin_attention_signal for select to authenticated
 using (coalesce(public.is_ovr_admin(),false));
do $rt$
begin
 if exists(select 1 from pg_catalog.pg_publication p where p.pubname='supabase_realtime' and not p.puballtables)
 and not exists(select 1 from pg_catalog.pg_publication_tables p where p.pubname='supabase_realtime'
 and p.schemaname='public' and p.tablename='ovr_admin_attention_signal') then
  execute 'alter publication supabase_realtime add table public.ovr_admin_attention_signal';
 end if;
end $rt$;

-- Never obstruct an actual paid reservation, Club request or signup because
-- of a wake-only notification. A bounded reconciliation in the read RPC
-- covers missed post-install source events (e.g. transient insertion error).
create table private.ovr_admin_attention_config(
 singleton boolean primary key default true check(singleton),
 installed_at timestamptz not null default clock_timestamp()
);
insert into private.ovr_admin_attention_config(singleton) values(true);
alter table private.ovr_admin_attention_config enable row level security;
revoke all on private.ovr_admin_attention_config from public,anon,authenticated,service_role;

create function private.ovr_admin_attention_wake() returns void
language plpgsql security definer set search_path='' as $$
begin
 update public.ovr_admin_attention_signal set revision=revision+1 where id;
exception when others then raise warning 'OVR attention wake deferred (%)',SQLSTATE;
end $$;

create function private.ovr_admin_attention_from_notification(p_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare n public.admin_notifications%rowtype;v_booking uuid;v_kind text;
begin
 select * into n from public.admin_notifications where id=p_id;
 if not found or n.user_id is null then return false;end if;
 if n.notification_type='account_registration' and n.account_type in ('customer','professional') then
  v_kind:=case when n.account_type='customer' then 'myovr_signup' else 'club_signup' end;
  if not exists(select 1 from auth.users u where u.id=n.user_id) then return false;end if;
  insert into private.ovr_admin_attention_events(kind,account_user_id,created_at)
  values(v_kind,n.user_id,n.created_at) on conflict do nothing;
  return found;
 elsif n.notification_type='customer_booking' and n.account_type='customer'
    and coalesce(n.payload->>'booking_id','') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
  v_booking:=(n.payload->>'booking_id')::uuid;
  -- Authoritative Stripe-settled booking and matching customer, never an unpaid
  -- draft or arbitrary field of a notification payload.
  if not exists(select 1 from public.customer_bookings b where b.id=v_booking and b.user_id=n.user_id
    and b.status<>'pending_payment' and ovr_driver_dispatch.auto_paid_booking(b.id)) then return false;end if;
  insert into private.ovr_admin_attention_events(kind,booking_id,created_at)
  values('myovr_booking',v_booking,n.created_at) on conflict do nothing;
  return found;
 end if;
 return false;
end $$;

create function private.ovr_admin_attention_notification_trigger() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if private.ovr_admin_attention_from_notification(new.id) then perform private.ovr_admin_attention_wake();end if;
 return new;
exception when others then raise warning 'OVR attention capture deferred (%)',SQLSTATE;return new;
end $$;
create trigger ovr_admin_attention_notification_added
 after insert on public.admin_notifications for each row
 when(new.notification_type in ('customer_booking','account_registration'))
 execute function private.ovr_admin_attention_notification_trigger();

create function private.ovr_admin_attention_club_trigger() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 -- Only first submission, not draft creation, admin review or later status edits.
 if new.status in ('submitted','under_review')
 and (tg_op='INSERT' or old.status='draft') then
  insert into private.ovr_admin_attention_events(kind,club_request_id,created_at)
  values('club_request',new.id,coalesce(new.company_finalized_at,now()))
  on conflict do nothing;
  if found then perform private.ovr_admin_attention_wake();end if;
 end if;
 return new;
exception when others then raise warning 'OVR Club attention capture deferred (%)',SQLSTATE;return new;
end $$;
create trigger ovr_admin_attention_club_submitted
 after insert or update of status on public.event_requests for each row
 execute function private.ovr_admin_attention_club_trigger();

-- One-time installation bootstrap: only still-actionable, future paid myOVR
-- and future non-draft Club requests. No past/processed or historical signups.
insert into private.ovr_admin_attention_events(kind,booking_id,created_at,bootstrap)
select 'myovr_booking',b.id,coalesce(b.payment_received_at,b.created_at),true
from public.customer_bookings b
where b.status in ('pending_validation','under_review') and b.pickup_at>now() and ovr_driver_dispatch.auto_paid_booking(b.id)
on conflict do nothing;
insert into private.ovr_admin_attention_events(kind,club_request_id,created_at,bootstrap)
select 'club_request',e.id,coalesce(e.company_finalized_at,e.created_at),true
from public.event_requests e
where e.status in ('submitted','under_review') and ovrclub_invite_private.event_deadline(e.event_date,e.start_time,e.end_time)>now()
on conflict do nothing;

-- Recovery limited to NEW source events after activation. Never replays old
-- signups or historical requests. Existing events and ACKs are not reset.
create function private.ovr_admin_attention_reconcile() returns void
language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_count integer:=0;activation timestamptz;
begin
 select installed_at into activation from private.ovr_admin_attention_config where singleton;
 for v_id in
  select n.id from public.admin_notifications n
  where n.created_at>=activation and n.user_id is not null
   and (
    (n.notification_type='account_registration' and n.account_type in ('customer','professional')
     and exists(select 1 from auth.users u where u.id=n.user_id)
     and not exists(select 1 from private.ovr_admin_attention_events e where e.account_user_id=n.user_id
       and e.kind=case when n.account_type='customer' then 'myovr_signup' else 'club_signup' end))
    or (n.notification_type='customer_booking' and n.account_type='customer'
     and exists(select 1 from public.customer_bookings b where b.id=case when coalesce(n.payload->>'booking_id','') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then (n.payload->>'booking_id')::uuid else null end
       and b.user_id=n.user_id and b.status<>'pending_payment' and ovr_driver_dispatch.auto_paid_booking(b.id)
       and not exists(select 1 from private.ovr_admin_attention_events e where e.booking_id=b.id)))
   )
  order by n.created_at,n.id limit 100
 loop
  begin if private.ovr_admin_attention_from_notification(v_id) then v_count:=v_count+1;end if;
  exception when others then raise warning 'OVR attention reconcile deferred (%)',SQLSTATE;end;
 end loop;
 insert into private.ovr_admin_attention_events(kind,club_request_id,created_at)
 select 'club_request',e.id,coalesce(e.company_finalized_at,e.created_at)
 from public.event_requests e
 where e.status in ('submitted','under_review')
  and coalesce(e.company_finalized_at,e.created_at)>=activation
  and not exists(select 1 from private.ovr_admin_attention_events a where a.club_request_id=e.id)
 order by coalesce(e.company_finalized_at,e.created_at),e.id limit 100
 on conflict do nothing;
 if found or v_count>0 then perform private.ovr_admin_attention_wake();end if;
end $$;

create function public.ovr_admin_attention_alerts(p_limit integer default 20) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();result jsonb;
begin
 if actor is null or not coalesce(public.is_ovr_admin(),false) then
  raise exception 'Accès administrateur vérifié requis' using errcode='42501';end if;
 if p_limit is null or p_limit not between 1 and 100 then raise exception 'Limite invalide' using errcode='22023';end if;
 -- Best-effort recovery before reading. Browsers cannot directly insert events.
 begin perform private.ovr_admin_attention_reconcile();
 exception when others then raise warning 'OVR attention reconciliation deferred (%)',SQLSTATE;end;
 with unseen as (
  select a.id,a.kind,coalesce(a.booking_id,a.club_request_id) as entity_id,a.created_at,
   case when a.kind='myovr_booking' then b.status when a.kind='club_request' then e.status else null end as status,
   case when a.kind='myovr_booking' then b.reservation_number else null end as reference
  from private.ovr_admin_attention_events a
  left join public.customer_bookings b on b.id=a.booking_id
  left join public.event_requests e on e.id=a.club_request_id
  where not exists(select 1 from private.ovr_admin_attention_ack m where m.admin_id=actor and m.alert_id=a.id)
   and (not a.bootstrap or
     (a.kind='myovr_booking' and b.status in ('pending_validation','under_review') and b.pickup_at>now() and ovr_driver_dispatch.auto_paid_booking(b.id))
     or (a.kind='club_request' and e.status in ('submitted','under_review') and ovrclub_invite_private.event_deadline(e.event_date,e.start_time,e.end_time)>now()))
 ), page as (
  select * from unseen order by created_at desc,id limit p_limit
 )
 select jsonb_build_object('total',(select count(*) from unseen),
  'counts',jsonb_build_object('myovr_booking',(select count(*) from unseen where kind='myovr_booking'),
   'club_request',(select count(*) from unseen where kind='club_request'),
   'myovr_signup',(select count(*) from unseen where kind='myovr_signup'),
   'club_signup',(select count(*) from unseen where kind='club_signup')),
  'alerts',coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at desc,p.id) from page p),'[]'::jsonb))
 into result;
 return result;
end $$;

create function public.ovr_admin_ack_attention_alerts(p_alert_ids uuid[]) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();v_count integer;v_new integer;
begin
 if actor is null or not coalesce(public.is_ovr_admin(),false) then
  raise exception 'Accès administrateur vérifié requis' using errcode='42501';end if;
 if p_alert_ids is null or cardinality(p_alert_ids)>100 then
  raise exception 'Liste invalide' using errcode='22023';end if;
 select count(*) into v_count from private.ovr_admin_attention_events e where e.id=any(p_alert_ids);
 insert into private.ovr_admin_attention_ack(admin_id,alert_id)
 select actor,e.id from private.ovr_admin_attention_events e where e.id=any(p_alert_ids)
 on conflict(admin_id,alert_id) do nothing;
 get diagnostics v_new=row_count;
 if v_new>0 then perform private.ovr_admin_attention_wake();end if;
 return jsonb_build_object('acknowledged',v_count);
end $$;

revoke all on function private.ovr_admin_attention_wake(),private.ovr_admin_attention_from_notification(uuid),
 private.ovr_admin_attention_notification_trigger(),private.ovr_admin_attention_club_trigger(),private.ovr_admin_attention_reconcile(),
 public.ovr_admin_attention_alerts(integer),public.ovr_admin_ack_attention_alerts(uuid[])
 from public,anon,authenticated,service_role;
grant execute on function public.ovr_admin_attention_alerts(integer),public.ovr_admin_ack_attention_alerts(uuid[]) to authenticated;
notify pgrst,'reload schema';
commit;
