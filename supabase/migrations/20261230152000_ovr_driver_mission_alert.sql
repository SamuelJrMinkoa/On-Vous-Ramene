begin;
set local lock_timeout='5s';

create table ovr_driver_dispatch.mission_alert_preferences(
 driver_id uuid primary key references auth.users(id) on delete cascade,
 enabled boolean not null default true,
 updated_at timestamptz not null default now()
);
create table ovr_driver_dispatch.mission_alert_control(
 singleton boolean primary key default true check(singleton),
 installed_at timestamptz not null default clock_timestamp(),
 next_send_at timestamptz not null default clock_timestamp(),
 next_launch_at timestamptz not null default clock_timestamp()
);
insert into ovr_driver_dispatch.mission_alert_control(singleton) values(true);
create table ovr_driver_dispatch.mission_alert_events(
 booking_id uuid primary key references public.customer_bookings(id) on delete cascade,
 event_id uuid not null references public.customer_booking_status_history(id) on delete cascade,
 captured_at timestamptz not null default now()
);
create table ovr_driver_dispatch.mission_alert_outbox(
 id uuid primary key default gen_random_uuid(),
 booking_id uuid not null references ovr_driver_dispatch.mission_alert_events(booking_id) on delete cascade,
 driver_id uuid not null references auth.users(id) on delete cascade,
 status text not null default 'pending' check(status in ('pending','sending','sent','ineligible','manual_review')),
 attempts smallint not null default 0 check(attempts between 0 and 8),
 created_at timestamptz not null default now(),
 next_attempt_at timestamptz not null default now(),
 first_attempt_at timestamptz,
 payload_digest bytea,
 lease_id uuid,
 lease_until timestamptz,
 provider_email_id text,
 sent_at timestamptz,
 unique(booking_id,driver_id)
);
alter table ovr_driver_dispatch.mission_alert_preferences enable row level security;
alter table ovr_driver_dispatch.mission_alert_control enable row level security;
alter table ovr_driver_dispatch.mission_alert_events enable row level security;
alter table ovr_driver_dispatch.mission_alert_outbox enable row level security;
revoke all on ovr_driver_dispatch.mission_alert_preferences,ovr_driver_dispatch.mission_alert_control,
 ovr_driver_dispatch.mission_alert_events,ovr_driver_dispatch.mission_alert_outbox from public,anon,authenticated,service_role;
create index ovr_mission_alert_due on ovr_driver_dispatch.mission_alert_outbox(next_attempt_at,id) where status in ('pending','sending');

-- No caller-supplied identity. The optional switch affects mission alerts ONLY.
create function public.ovr_driver_mission_alert_preference() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare d uuid:=auth.uid();
begin
 if d is null or not coalesce(public.ovr_driver_secret_unlocked(),false)
    or not coalesce(ovr_driver_dispatch.driver_eligible(d),false)
    or not exists(select 1 from public.ovr_driver_profiles p where p.user_id=d and p.archived_at is null)
 then raise exception 'Profil chauffeur actif requis' using errcode='42501';end if;
 return jsonb_build_object('enabled',coalesce((select p.enabled from ovr_driver_dispatch.mission_alert_preferences p where p.driver_id=d),true));
end $$;
create function public.ovr_driver_set_mission_alert_preference(p_enabled boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare d uuid:=auth.uid();
begin
 perform public.ovr_driver_mission_alert_preference();
 if p_enabled is null then raise exception 'Préférence invalide' using errcode='22023';end if;
 insert into ovr_driver_dispatch.mission_alert_preferences(driver_id,enabled) values(d,p_enabled)
 on conflict(driver_id) do update set enabled=excluded.enabled,updated_at=now();
 return jsonb_build_object('enabled',p_enabled);
end $$;
revoke all on function public.ovr_driver_mission_alert_preference(),public.ovr_driver_set_mission_alert_preference(boolean)
 from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_mission_alert_preference(),public.ovr_driver_set_mission_alert_preference(boolean) to authenticated;

-- Every active opted-in driver can receive alerts; schedule checks belong to claiming.
-- Broadcast only the driver's own email and pickup date/time. No customer data
-- (names, email, phone, street addresses, booking reference) leaves the database.
create function ovr_driver_dispatch.mission_alert_payload(p_booking_id uuid,p_driver_id uuid)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('recipient',lower(btrim(u.email)),'pickup_at',b.pickup_at)
 from public.customer_bookings b
 join auth.users u on u.id=p_driver_id
 left join ovr_driver_dispatch.mission_alert_preferences p on p.driver_id=p_driver_id
 where b.id=p_booking_id and b.status in ('pending_validation','under_review')
  and b.pickup_at>now() and b.user_id<>p_driver_id and coalesce(p.enabled,true)
  and length(btrim(coalesce(u.email,''))) between 3 and 254
  and btrim(u.email) ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  and ovr_driver_dispatch.driver_eligible(p_driver_id)
  and exists(select 1 from public.ovr_driver_profiles d where d.user_id=p_driver_id and d.archived_at is null)
  and ovr_driver_dispatch.auto_paid_booking(b.id)
  and not exists(select 1 from ovr_driver_dispatch.responses r
    where r.booking_id=b.id and (r.decision='accepted' or (r.driver_id=p_driver_id and r.decision='rejected')))
 limit 1;
$$;

-- Capture each NEW paid booking exactly once, including a zero-recipient result.
-- Recovery after a transient queue failure is limited to post-activation events.
create function ovr_driver_dispatch.capture_mission_alert(p_outbox_id uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare v_booking uuid;v_event uuid;v_count integer;v_min timestamptz;
begin
 select installed_at into v_min from ovr_driver_dispatch.mission_alert_control where singleton;
 select b.id,h.id into v_booking,v_event
 from public.customer_booking_email_outbox n
 join public.customer_bookings b on b.id=n.booking_id
 join public.customer_booking_status_history h on h.id=n.event_id and h.booking_id=b.id
 where n.id=p_outbox_id and n.event_type='booking_created' and h.status='pending_validation'
  and h.actor_user_id=b.user_id and h.created_at>=v_min and n.created_at>=v_min
  and b.payment_received_at>=v_min and b.payment_received_at>now()-interval '23 hours'
  and b.status in ('pending_validation','under_review') and b.pickup_at>now()
  and ovr_driver_dispatch.auto_paid_booking(b.id)
  and not exists(select 1 from ovr_driver_dispatch.responses r where r.booking_id=b.id and r.decision='accepted');
 if v_booking is null then return 0;end if;
 insert into ovr_driver_dispatch.mission_alert_events(booking_id,event_id) values(v_booking,v_event)
 on conflict(booking_id) do nothing;
 if not found then return 0;end if;
 insert into ovr_driver_dispatch.mission_alert_outbox(booking_id,driver_id)
 select v_booking,p.user_id from public.ovr_driver_profiles p
 where p.state='active' and p.photo_status='approved' and p.archived_at is null
  and ovr_driver_dispatch.mission_alert_payload(v_booking,p.user_id) is not null
 on conflict(booking_id,driver_id) do nothing;
 get diagnostics v_count=row_count;
 return v_count;
end $$;

-- One wake per 20 seconds, without embedding any recipient or booking details.
-- A scheduled sweep retries unseen post-install events and unsent alerts.
create function ovr_driver_dispatch.launch_mission_alert_worker() returns boolean
language plpgsql security definer set search_path='' as $$
declare v_key text;v_secret text;
begin
 if not exists(select 1 from ovr_driver_dispatch.mission_alert_outbox q
   where q.next_attempt_at<=now() and (q.status='pending' or (q.status='sending' and q.lease_until<=now()))) then return false;end if;
 select decrypted_secret into v_secret from vault.decrypted_secrets where name='OVR_BOOKING_WEBHOOK_SECRET' limit 1;
 select decrypted_secret into v_key from vault.decrypted_secrets where name='OVR_BOOKING_PUBLISHABLE_KEY' limit 1;
 if coalesce(v_secret,'')='' or coalesce(v_key,'')='' then return false;end if;
 update ovr_driver_dispatch.mission_alert_control set next_launch_at=clock_timestamp()+interval '20 seconds'
 where singleton and next_launch_at<=clock_timestamp();
 if not found then return false;end if;
 perform net.http_post(
  url:='https://wipiaowobcylrqqcpmlt.supabase.co/functions/v1/driver-mission-alert',
  headers:=jsonb_build_object('Content-Type','application/json','apikey',v_key,'x-ovr-booking-secret',v_secret),
  body:=jsonb_build_object('run',true),timeout_milliseconds:=45000);
 return true;
end $$;
create function ovr_driver_dispatch.on_mission_alert_event() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 perform ovr_driver_dispatch.capture_mission_alert(new.id);
 begin perform ovr_driver_dispatch.launch_mission_alert_worker();exception when others then
  raise warning 'OVR mission alert wake deferred (%)',SQLSTATE;
 end;
 return new;
exception when others then
 -- Alerts never interrupt payment settlement. Sweep can recover this event.
 raise warning 'OVR mission alert capture deferred (%)',SQLSTATE;
 return new;
end $$;
create trigger ovr_driver_mission_alert_on_paid_request
 after insert on public.customer_booking_email_outbox for each row when(new.event_type='booking_created')
 execute function ovr_driver_dispatch.on_mission_alert_event();

create function ovr_driver_dispatch.sweep_mission_alerts() returns integer
language plpgsql security definer set search_path='' as $$
declare v_id uuid;v_count integer:=0;
begin
 for v_id in
  select n.id from public.customer_booking_email_outbox n
  join public.customer_bookings b on b.id=n.booking_id
  join public.customer_booking_status_history h on h.id=n.event_id and h.booking_id=b.id
  cross join ovr_driver_dispatch.mission_alert_control c
  where n.event_type='booking_created' and h.status='pending_validation' and h.actor_user_id=b.user_id
   and h.created_at>=c.installed_at and n.created_at>=c.installed_at and b.payment_received_at>=c.installed_at
   and b.payment_received_at>now()-interval '23 hours' and b.pickup_at>now()
   and b.status in ('pending_validation','under_review') and ovr_driver_dispatch.auto_paid_booking(b.id)
   and not exists(select 1 from ovr_driver_dispatch.responses r where r.booking_id=b.id and r.decision='accepted')
   and not exists(select 1 from ovr_driver_dispatch.mission_alert_events e where e.booking_id=b.id)
  order by n.created_at,n.id limit 50
 loop
  begin v_count:=v_count+ovr_driver_dispatch.capture_mission_alert(v_id);
   exception when others then raise warning 'OVR mission alert capture retry deferred (%)',SQLSTATE;
  end;
 end loop;
 begin perform ovr_driver_dispatch.launch_mission_alert_worker();
 exception when others then raise warning 'OVR mission alert wake retry deferred (%)',SQLSTATE;end;
 return v_count;
end $$;

-- Global mission-alert rate gate plus unique row leases. Even duplicate webhook
-- jobs cannot claim concurrent alerts too quickly. Other transactional streams
-- use their existing workers; provider 429 also triggers exponential retry.
create function public.ovr_driver_mission_alert_claim() returns jsonb
language plpgsql security definer set search_path='' as $$
declare q ovr_driver_dispatch.mission_alert_outbox%rowtype;v jsonb;d bytea;ts timestamptz:=clock_timestamp();v_next timestamptz;
begin
 select next_send_at into v_next from ovr_driver_dispatch.mission_alert_control where singleton for update;
 if v_next>ts then return jsonb_build_object('status','throttled');end if;
 for q in
  select * from ovr_driver_dispatch.mission_alert_outbox o where o.next_attempt_at<=ts
    and (o.status='pending' or (o.status='sending' and o.lease_until<=ts))
  order by o.next_attempt_at,o.id limit 40 for update skip locked
 loop
  if q.attempts>=8 or q.created_at+interval '23 hours'<=ts then
   update ovr_driver_dispatch.mission_alert_outbox set status='manual_review',lease_id=null,lease_until=null where id=q.id;
   continue;
  end if;
  v:=ovr_driver_dispatch.mission_alert_payload(q.booking_id,q.driver_id);
  if v is null then
   update ovr_driver_dispatch.mission_alert_outbox set status='ineligible',lease_id=null,lease_until=null where id=q.id;
   continue;
  end if;
  d:=extensions.digest(v::text,'sha256');
  if q.payload_digest is not null and q.payload_digest<>d then
   update ovr_driver_dispatch.mission_alert_outbox set status='manual_review',lease_id=null,lease_until=null where id=q.id;
   continue;
  end if;
  update ovr_driver_dispatch.mission_alert_outbox set status='sending',lease_id=gen_random_uuid(),lease_until=ts+interval '90 seconds',
   attempts=q.attempts+1,first_attempt_at=coalesce(q.first_attempt_at,ts),payload_digest=d where id=q.id returning * into q;
  update ovr_driver_dispatch.mission_alert_control set next_send_at=clock_timestamp()+interval '900 milliseconds' where singleton;
  return v||jsonb_build_object('status','claimed','id',q.id,'lease_id',q.lease_id);
 end loop;
 return jsonb_build_object('status','empty');
end $$;

-- Recheck immediately before the provider call: opt-out, suspension, payment
-- refund, assignment, or changed pickup all stop the still-queued message.
create function public.ovr_driver_mission_alert_verify(p_id uuid,p_lease_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare q ovr_driver_dispatch.mission_alert_outbox%rowtype;v jsonb;
begin
 select * into q from ovr_driver_dispatch.mission_alert_outbox
 where id=p_id and lease_id=p_lease_id and status='sending' and lease_until>clock_timestamp() for update;
 if not found then return false;end if;
 v:=ovr_driver_dispatch.mission_alert_payload(q.booking_id,q.driver_id);
 if v is null then
  update ovr_driver_dispatch.mission_alert_outbox set status='ineligible',lease_id=null,lease_until=null where id=q.id;return false;end if;
 if q.payload_digest is distinct from extensions.digest(v::text,'sha256') then
  update ovr_driver_dispatch.mission_alert_outbox set status='manual_review',lease_id=null,lease_until=null where id=q.id;return false;end if;
 return true;
end $$;
create function public.ovr_driver_mission_alert_finish(p_id uuid,p_lease_id uuid,p_provider_id text,p_retryable boolean) returns boolean
language plpgsql security definer set search_path='' as $$
declare v_provider text:=nullif(btrim(p_provider_id),'');
begin
 if p_id is null or p_lease_id is null or p_retryable is null or length(v_provider)>128 then return false;end if;
 update ovr_driver_dispatch.mission_alert_outbox set
  status=case when v_provider is not null then 'sent' when p_retryable and attempts<8 then 'pending' else 'manual_review' end,
  provider_email_id=v_provider,sent_at=case when v_provider is not null then clock_timestamp() else null end,
  next_attempt_at=clock_timestamp()+least(30,power(2,attempts-1)::integer)*interval '1 minute',lease_id=null,lease_until=null
 where id=p_id and lease_id=p_lease_id and status='sending';
 return found;
end $$;

revoke all on function ovr_driver_dispatch.mission_alert_payload(uuid,uuid),ovr_driver_dispatch.capture_mission_alert(uuid),
 ovr_driver_dispatch.launch_mission_alert_worker(),ovr_driver_dispatch.on_mission_alert_event(),ovr_driver_dispatch.sweep_mission_alerts(),
 public.ovr_driver_mission_alert_claim(),public.ovr_driver_mission_alert_verify(uuid,uuid),public.ovr_driver_mission_alert_finish(uuid,uuid,text,boolean)
 from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_mission_alert_claim(),public.ovr_driver_mission_alert_verify(uuid,uuid),
 public.ovr_driver_mission_alert_finish(uuid,uuid,text,boolean) to service_role;
select cron.schedule('ovr-driver-mission-alert-retry','* * * * *',$job$select ovr_driver_dispatch.sweep_mission_alerts();$job$);
notify pgrst,'reload schema';
commit;
