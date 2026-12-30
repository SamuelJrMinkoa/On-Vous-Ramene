begin;
set local lock_timeout='5s';

-- Each new mission mail gets one OFF-only capability, generated deterministically
-- by the trusted worker using a domain-separated HMAC. Store ONLY the SHA-256
-- digest, never the token or raw recipient. Scope is one driver and this action.
create table ovr_driver_dispatch.mission_offlink_control(
 singleton boolean primary key default true check(singleton),
 installed_at timestamptz not null default clock_timestamp()
);
insert into ovr_driver_dispatch.mission_offlink_control(singleton) values(true);
create table ovr_driver_dispatch.mission_offlinks(
 outbox_id uuid primary key references ovr_driver_dispatch.mission_alert_outbox(id) on delete cascade,
 driver_id uuid not null references auth.users(id) on delete cascade,
 token_digest bytea not null unique check(octet_length(token_digest)=32),
 recipient_digest bytea not null check(octet_length(recipient_digest)=32),
 expires_at timestamptz not null,
 consumed_at timestamptz
);
create table ovr_driver_dispatch.mission_offlink_rate(
 singleton boolean primary key default true check(singleton),
 bucket_at timestamptz not null default date_trunc('minute',clock_timestamp()),
 attempts integer not null default 0 check(attempts between 0 and 180)
);
insert into ovr_driver_dispatch.mission_offlink_rate(singleton) values(true);
alter table ovr_driver_dispatch.mission_offlink_control enable row level security;
alter table ovr_driver_dispatch.mission_offlinks enable row level security;
alter table ovr_driver_dispatch.mission_offlink_rate enable row level security;
revoke all on ovr_driver_dispatch.mission_offlink_control,ovr_driver_dispatch.mission_offlinks,
 ovr_driver_dispatch.mission_offlink_rate from public,anon,authenticated,service_role;

create function public.ovr_driver_mission_offlink_register(p_id uuid,p_lease_id uuid,p_digest text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare q ovr_driver_dispatch.mission_alert_outbox%rowtype;
 t ovr_driver_dispatch.mission_offlinks%rowtype;
 v jsonb;d bytea;recipient bytea;activation timestamptz;
begin
 if p_id is null or p_lease_id is null or p_digest is null or p_digest !~ '^[0-9a-f]{64}$'
 then return jsonb_build_object('state','unavailable');end if;
 select * into q from ovr_driver_dispatch.mission_alert_outbox
 where id=p_id and lease_id=p_lease_id and status='sending' and lease_until>clock_timestamp() for update;
 if not found then return jsonb_build_object('state','unavailable');end if;
 v:=ovr_driver_dispatch.mission_alert_payload(q.booking_id,q.driver_id);
 if v is null then
  update ovr_driver_dispatch.mission_alert_outbox set status='ineligible',lease_id=null,lease_until=null where id=q.id;
  return jsonb_build_object('state','unavailable');end if;
 if q.payload_digest is distinct from extensions.digest(v::text,'sha256') then
  update ovr_driver_dispatch.mission_alert_outbox set status='manual_review',lease_id=null,lease_until=null where id=q.id;
  return jsonb_build_object('state','manual_review');end if;
 d:=decode(p_digest,'hex');
 recipient:=extensions.digest(v->>'recipient','sha256');
 select * into t from ovr_driver_dispatch.mission_offlinks where outbox_id=q.id for update;
 if found then
  -- Same token across retries: changing the key, body or recipient after an
  -- uncertain provider call would break Resend's idempotency. Stop safely.
  if t.token_digest is distinct from d or t.recipient_digest is distinct from recipient or t.driver_id<>q.driver_id then
   update ovr_driver_dispatch.mission_alert_outbox set status='manual_review',lease_id=null,lease_until=null where id=q.id;
   return jsonb_build_object('state','manual_review');end if;
  return jsonb_build_object('state','ready');
 end if;
 select installed_at into activation from ovr_driver_dispatch.mission_offlink_control where singleton;
 -- Already-attempted pre-rollout jobs must retry the exact legacy email body
 -- (provider may have received it). New jobs and unattempted old ones get link.
 if q.created_at<activation and q.attempts>1 then return jsonb_build_object('state','legacy');end if;
 insert into ovr_driver_dispatch.mission_offlinks(outbox_id,driver_id,token_digest,recipient_digest,expires_at)
 values(q.id,q.driver_id,d,recipient,q.created_at+interval '7 days');
 return jsonb_build_object('state','ready');
end $$;

-- Only the public edge function's service role can call this RPC; browser has
-- no access. Valid capability can SET OFF only, once. Replay never changes state.
create function public.ovr_driver_mission_offlink_consume(p_digest text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare t ovr_driver_dispatch.mission_offlinks%rowtype;
 v_bucket timestamptz:=date_trunc('minute',clock_timestamp());v_count integer;v_email text;
begin
 if p_digest is null or p_digest !~ '^[0-9a-f]{64}$' then return jsonb_build_object('state','unavailable');end if;
 -- Bounded global service rate; no IP/address/token logging or per-user lookup.
 update ovr_driver_dispatch.mission_offlink_rate set
   attempts=case when bucket_at=v_bucket then attempts+1 else 1 end,
   bucket_at=v_bucket
 where singleton and (bucket_at<>v_bucket or attempts<180) returning attempts into v_count;
 if not found then return jsonb_build_object('state','rate_limited');end if;
 select * into t from ovr_driver_dispatch.mission_offlinks
 where token_digest=decode(p_digest,'hex') for update;
 if not found or t.expires_at<=clock_timestamp() then return jsonb_build_object('state','unavailable');end if;
 if t.consumed_at is not null then return jsonb_build_object('state','already_used');end if;
 -- Same lock as dashboard setter and assignment RPCs; no booking lock or mutation.
 -- A suspended/pending driver may still set OFF harmlessly; never activates them.
 perform 1 from public.ovr_driver_profiles p where p.user_id=t.driver_id and p.archived_at is null for update;
 if not found then return jsonb_build_object('state','unavailable');end if;
 select lower(btrim(u.email)) into v_email from auth.users u
 where u.id=t.driver_id and u.email_confirmed_at is not null;
 if v_email is null or extensions.digest(v_email,'sha256') is distinct from t.recipient_digest
 then return jsonb_build_object('state','unavailable');end if;
 insert into ovr_driver_dispatch.driver_availability(driver_id,online) values(t.driver_id,false)
 on conflict(driver_id) do update set online=false,updated_at=now();
 update ovr_driver_dispatch.mission_offlinks set consumed_at=clock_timestamp() where outbox_id=t.outbox_id;
 return jsonb_build_object('state','success');
end $$;
revoke all on function public.ovr_driver_mission_offlink_register(uuid,uuid,text),
 public.ovr_driver_mission_offlink_consume(text) from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_mission_offlink_register(uuid,uuid,text),
 public.ovr_driver_mission_offlink_consume(text) to service_role;
notify pgrst,'reload schema';
commit;
