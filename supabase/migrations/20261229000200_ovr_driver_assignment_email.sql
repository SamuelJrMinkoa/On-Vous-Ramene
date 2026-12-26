begin;
set local lock_timeout='3s';

create table ovr_driver_dispatch.assignment_email_outbox (
 id uuid primary key default gen_random_uuid(),
 booking_id uuid not null references public.customer_bookings(id) on delete cascade,
 event_id uuid not null references public.customer_booking_status_history(id) on delete cascade,
 driver_id uuid not null references auth.users(id) on delete cascade,
 assigned_at timestamptz not null,
 status text not null default 'pending' check(status in ('pending','sending','sent','ineligible','manual_review')),
 attempts smallint not null default 0 check(attempts between 0 and 8),
 payload_digest bytea,
 first_attempt_at timestamptz,
 next_attempt_at timestamptz not null default now(),
 lease_id uuid,
 lease_until timestamptz,
 provider_email_id text,
 sent_at timestamptz,
 unique(booking_id,event_id,driver_id)
);
alter table ovr_driver_dispatch.assignment_email_outbox enable row level security;
revoke all on ovr_driver_dispatch.assignment_email_outbox from public,anon,authenticated,service_role;
create index ovr_driver_assignment_email_due on ovr_driver_dispatch.assignment_email_outbox(next_attempt_at,id)
 where status in ('pending','sending');

create function ovr_driver_dispatch.dispatch_assignment_email(p_id uuid default null)
returns integer language plpgsql security definer set search_path='' as $$
declare v_secret text; v_key text; v_id uuid; v_count int:=0;
begin
 select decrypted_secret into v_secret from vault.decrypted_secrets where name='OVR_BOOKING_WEBHOOK_SECRET' limit 1;
 select decrypted_secret into v_key from vault.decrypted_secrets where name='OVR_BOOKING_PUBLISHABLE_KEY' limit 1;
 if coalesce(v_secret,'')='' or coalesce(v_key,'')='' then return 0; end if;
 for v_id in select id from ovr_driver_dispatch.assignment_email_outbox
  where (p_id is null or id=p_id) and next_attempt_at<=now()
    and (status='pending' or (status='sending' and lease_until<=now()))
  order by next_attempt_at,id limit 40
 loop
  perform net.http_post(
   url:='https://wipiaowobcylrqqcpmlt.supabase.co/functions/v1/driver-assignment-email',
   headers:=jsonb_build_object('Content-Type','application/json','apikey',v_key,'x-ovr-booking-secret',v_secret),
   body:=jsonb_build_object('outbox_id',v_id),timeout_milliseconds:=18000);
  v_count:=v_count+1;
 end loop;
 return v_count;
end $$;

create function ovr_driver_dispatch.queue_assignment_email(p_booking_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
 insert into ovr_driver_dispatch.assignment_email_outbox(booking_id,event_id,driver_id,assigned_at)
 select b.id,h.id,r.driver_id,r.decided_at
 from public.customer_bookings b
 join ovr_driver_dispatch.responses r on r.booking_id=b.id and r.decision='accepted' and r.assignment_source='admin'
 join lateral (select l.id,l.status from public.customer_booking_status_history l where l.booking_id=b.id
   order by l.created_at desc,l.id desc limit 1) h on h.status='accepted'
 where b.id=p_booking_id and b.status='accepted' and b.pickup_at>clock_timestamp()
   and ovr_driver_dispatch.driver_eligible(r.driver_id)
 on conflict (booking_id,event_id,driver_id) do nothing
 returning id into v_id;
 if v_id is not null then
  begin
   perform ovr_driver_dispatch.dispatch_assignment_email(v_id);
  exception when others then
   raise warning 'OVR assignment email launch deferred: %', SQLSTATE;
  end;
 end if;
end $$;

create function ovr_driver_dispatch.on_assignment_email_event()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform ovr_driver_dispatch.queue_assignment_email(new.booking_id);
 return new;
end $$;

create trigger ovr_driver_assignment_email_on_confirmation
 after insert on public.customer_booking_status_history
 for each row when (new.status='accepted') execute function ovr_driver_dispatch.on_assignment_email_event();
create trigger ovr_driver_assignment_email_on_assignment
 after insert or update of decision,assignment_source on ovr_driver_dispatch.responses
 for each row when (new.decision='accepted' and new.assignment_source='admin')
 execute function ovr_driver_dispatch.on_assignment_email_event();

create function public.ovr_driver_assignment_email_claim(p_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare q ovr_driver_dispatch.assignment_email_outbox%rowtype; v jsonb; digest bytea; ts timestamptz:=clock_timestamp();
begin
 select * into q from ovr_driver_dispatch.assignment_email_outbox where id=p_id for update;
 if not found then return jsonb_build_object('status','not_queued'); end if;
 if q.status in ('sent','ineligible','manual_review') then return jsonb_build_object('status',q.status); end if;
 if q.status='sending' and q.lease_until>ts then return jsonb_build_object('status','in_progress'); end if;
 if q.next_attempt_at>ts then return jsonb_build_object('status','retryable'); end if;
 if q.attempts>=8 or q.first_attempt_at<=ts-interval '23 hours' then
  update ovr_driver_dispatch.assignment_email_outbox set status='manual_review',lease_id=null,lease_until=null where id=p_id;
  return jsonb_build_object('status','manual_review');
 end if;
 select jsonb_build_object(
  'recipient',lower(btrim(u.email)), 'reference',b.reservation_number,
  'customer_name',btrim(concat_ws(' ',b.customer_first_name,b.customer_last_name)), 'customer_phone',b.customer_phone,
  'origin',b.origin_label, 'destination',b.destination_label,
  'pickup_at',b.pickup_at, 'avatar_path',a.name
 ) into v
 from public.customer_bookings b
 join ovr_driver_dispatch.responses r on r.booking_id=b.id and r.driver_id=q.driver_id
    and r.decision='accepted' and r.assignment_source='admin' and r.decided_at=q.assigned_at
 join lateral (select l.id,l.status from public.customer_booking_status_history l where l.booking_id=b.id
   order by l.created_at desc,l.id desc limit 1) h on h.status='accepted' and h.id=q.event_id
 join auth.users u on u.id=q.driver_id and nullif(btrim(u.email),'') is not null
 left join public.profiles p on p.id=b.user_id
 left join storage.objects a on a.bucket_id='my-ovr-avatars' and a.owner_id=b.user_id::text
   and a.name=p.avatar_path and split_part(a.name,'/',1)=b.user_id::text
   and a.name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|webp)$'
   and a.metadata->>'mimetype' in ('image/jpeg','image/png','image/webp')
   and case when a.metadata->>'size' ~ '^[0-9]{1,8}$'
            then (a.metadata->>'size')::integer between 12 and 3145728 else false end
 where b.id=q.booking_id and b.status='accepted' and b.pickup_at>ts
  and ovr_driver_dispatch.driver_eligible(q.driver_id);
 if v is null then
  update ovr_driver_dispatch.assignment_email_outbox set status='ineligible',lease_id=null,lease_until=null where id=p_id;
  return jsonb_build_object('status','ineligible');
 end if;
 digest:=extensions.digest(v::text,'sha256');
 if q.payload_digest is not null and q.payload_digest<>digest then
  update ovr_driver_dispatch.assignment_email_outbox set status='manual_review',lease_id=null,lease_until=null where id=p_id;
  return jsonb_build_object('status','manual_review');
 end if;
 update ovr_driver_dispatch.assignment_email_outbox set status='sending',lease_id=gen_random_uuid(),
  lease_until=ts+interval '90 seconds',attempts=q.attempts+1,first_attempt_at=coalesce(q.first_attempt_at,ts),payload_digest=digest
 where id=p_id returning * into q;
 return v||jsonb_build_object('status','claimed','lease_id',q.lease_id);
end $$;

create function public.ovr_driver_assignment_email_finish(p_id uuid,p_lease_id uuid,p_provider_id text,p_retryable boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare provider text:=nullif(btrim(p_provider_id),'');
begin
 if p_id is null or p_lease_id is null or p_retryable is null or char_length(provider)>128 then return false; end if;
 update ovr_driver_dispatch.assignment_email_outbox set
  status=case when provider is not null then 'sent' when p_retryable and attempts<8 then 'pending' else 'manual_review' end,
  provider_email_id=provider,sent_at=case when provider is not null then clock_timestamp() else null end,
  next_attempt_at=clock_timestamp()+interval '1 minute',lease_id=null,lease_until=null
 where id=p_id and lease_id=p_lease_id and status='sending';
 return found;
end $$;

revoke all on function ovr_driver_dispatch.dispatch_assignment_email(uuid),ovr_driver_dispatch.queue_assignment_email(uuid),
 ovr_driver_dispatch.on_assignment_email_event(),public.ovr_driver_assignment_email_claim(uuid),
 public.ovr_driver_assignment_email_finish(uuid,uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_assignment_email_claim(uuid),
 public.ovr_driver_assignment_email_finish(uuid,uuid,text,boolean) to service_role;
select cron.schedule('ovr-driver-assignment-email-retry','* * * * *',$job$select ovr_driver_dispatch.dispatch_assignment_email();$job$);
notify pgrst,'reload schema';
commit;
