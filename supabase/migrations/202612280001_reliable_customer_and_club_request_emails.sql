-- Additive notification repair. Existing bookings and requests are untouched.
begin;

create table if not exists public.ovrclub_service_request_email_outbox (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique references public.event_requests(id) on delete cascade,
  delivery_status text not null default 'pending' check (delivery_status in ('pending','sent','failed')),
  resend_email_id text,
  attempt_count integer not null default 0,
  last_error text not null default '',
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
alter table public.ovrclub_service_request_email_outbox enable row level security;
revoke all on public.ovrclub_service_request_email_outbox from public, anon, authenticated;
grant select, update on public.ovrclub_service_request_email_outbox to service_role;

create or replace function public.dispatch_myovr_booking_created_email()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public, net, vault as $$
declare
  webhook_secret text;
  public_key text;
  booking_snapshot jsonb;
begin
  select decrypted_secret into webhook_secret from vault.decrypted_secrets where name='OVR_BOOKING_WEBHOOK_SECRET' limit 1;
  select decrypted_secret into public_key from vault.decrypted_secrets where name='OVR_BOOKING_PUBLISHABLE_KEY' limit 1;
  if coalesce(webhook_secret,'')='' or coalesce(public_key,'')='' then
    raise warning 'OVR booking email dispatch secrets are not configured in Supabase Vault';
    return new;
  end if;
  select to_jsonb(b) into booking_snapshot from public.customer_bookings b where b.id=new.booking_id;
  if booking_snapshot is null then
    raise warning 'OVR booking email snapshot was not available';
    return new;
  end if;
  perform net.http_post(
    url := 'https://wipiaowobcylrqqcpmlt.supabase.co/functions/v1/process-customer-booking-email',
    headers := jsonb_build_object('Content-Type','application/json','apikey',public_key,'x-ovr-booking-secret',webhook_secret),
    body := jsonb_build_object('bookingId',new.booking_id::text,'outboxId',new.id::text,'booking',booking_snapshot,'outbox',to_jsonb(new)),
    timeout_milliseconds := 10000
  );
  return new;
exception when others then
  raise warning 'OVR booking email dispatch queue request failed: %', SQLSTATE;
  return new;
end;
$$;

create or replace function public.dispatch_ovrclub_service_request_email()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public, net, vault as $$
declare
  webhook_secret text;
  public_key text;
  business_snapshot jsonb;
  outbox_row public.ovrclub_service_request_email_outbox;
begin
  select decrypted_secret into webhook_secret from vault.decrypted_secrets where name='OVR_BOOKING_WEBHOOK_SECRET' limit 1;
  select decrypted_secret into public_key from vault.decrypted_secrets where name='OVR_BOOKING_PUBLISHABLE_KEY' limit 1;
  if coalesce(webhook_secret,'')='' or coalesce(public_key,'')='' then
    raise warning 'OVR Club request email dispatch secrets are not configured in Supabase Vault';
    return new;
  end if;
  insert into public.ovrclub_service_request_email_outbox(request_id)
    values(new.id) on conflict(request_id) do update set request_id=excluded.request_id
    returning * into outbox_row;
  select jsonb_build_object('name',b.name,'legal_name',b.legal_name,'siret',b.siret,'phone',b.phone,'address',b.address,'status',b.status)
    into business_snapshot from public.businesses b where b.id=new.business_id;
  perform net.http_post(
    url := 'https://wipiaowobcylrqqcpmlt.supabase.co/functions/v1/notify-ovrclub-service-request',
    headers := jsonb_build_object('Content-Type','application/json','apikey',public_key,'x-ovr-booking-secret',webhook_secret),
    body := jsonb_build_object('request',to_jsonb(new),'business',coalesce(business_snapshot,'{}'::jsonb),'outbox',to_jsonb(outbox_row)),
    timeout_milliseconds := 10000
  );
  return new;
exception when others then
  raise warning 'OVR Club service request email dispatch queue request failed: %', SQLSTATE;
  return new;
end;
$$;

revoke all on function public.dispatch_ovrclub_service_request_email() from public, anon, authenticated;
drop trigger if exists ovrclub_service_request_email_dispatch_after_insert on public.event_requests;
create trigger ovrclub_service_request_email_dispatch_after_insert
after insert on public.event_requests
for each row execute function public.dispatch_ovrclub_service_request_email();

commit;
notify pgrst,'reload schema';
