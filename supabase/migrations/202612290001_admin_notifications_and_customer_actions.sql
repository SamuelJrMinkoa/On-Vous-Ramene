begin;

-- OVR Admin notification preferences. E-mail stays enabled by default. Existing
-- admin browser subscriptions enable push; otherwise the admin explicitly opts in.
create table if not exists public.admin_notification_preferences (
  notification_key text primary key check (notification_key in ('account_registration','customer_booking','professional_service_request')),
  email_enabled boolean not null default true,
  push_enabled boolean not null default false,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.admin_notification_preferences enable row level security;
revoke all on public.admin_notification_preferences from public, anon;
grant select, insert, update on public.admin_notification_preferences to authenticated;
drop policy if exists admin_notification_preferences_admin_access on public.admin_notification_preferences;
create policy admin_notification_preferences_admin_access on public.admin_notification_preferences
  for all to authenticated using (public.is_ovr_admin()) with check (public.is_ovr_admin());

insert into public.admin_notification_preferences(notification_key,email_enabled,push_enabled)
select keys.notification_key,true,exists (
  select 1 from public.web_push_subscriptions subscriptions
  join public.user_roles roles on roles.user_id=subscriptions.user_id and roles.role='admin'
  where subscriptions.disabled_at is null
)
from (values ('account_registration'),('customer_booking'),('professional_service_request')) as keys(notification_key)
on conflict (notification_key) do nothing;

create table if not exists public.customer_booking_sms_outbox (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null unique references public.customer_booking_status_history(id) on delete cascade,
  booking_id uuid not null references public.customer_bookings(id) on delete cascade,
  delivery_status text not null default 'pending' check (delivery_status in ('pending','sent','failed','not_configured')),
  provider_message_id text,
  last_error text not null default '',
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
alter table public.customer_booking_sms_outbox enable row level security;
revoke all on public.customer_booking_sms_outbox from public,anon,authenticated;
grant select,insert,update on public.customer_booking_sms_outbox to service_role;

-- OVR Club service requests become in-app/admin realtime notifications as soon
-- as they are saved. The existing email outbox trigger remains in place.
create or replace function public.notify_ovr_admin_professional_request()
returns trigger language plpgsql security definer set search_path = '' as $$
declare company_name text;
begin
  select coalesce(nullif(b.legal_name,''),b.name) into company_name
  from public.businesses b where b.id=new.business_id;
  insert into public.admin_notifications(notification_type,user_id,account_type,payload)
  values ('professional_service_request',new.created_by,'professional',jsonb_build_object(
    'request_id',new.id,'business_id',new.business_id,'business_name',company_name,
    'event_name',new.event_name,'contact_name',new.contact_name,'contact_email',new.contact_email,
    'contact_phone',new.contact_phone,'event_date',new.event_date,'created_at',new.created_at
  ));
  return new;
end;
$$;
revoke all on function public.notify_ovr_admin_professional_request() from public,anon,authenticated;
drop trigger if exists ovr_admin_professional_request_notification on public.event_requests;
create trigger ovr_admin_professional_request_notification after insert on public.event_requests
for each row execute function public.notify_ovr_admin_professional_request();

-- Respect the administrator's email preferences while continuing to retain
-- every event in the in-app admin notification feed.
create or replace function public.dispatch_ovr_account_registration_email()
returns trigger language plpgsql security definer set search_path = pg_catalog, public, net, vault as $$
declare webhook_secret text; public_key text; notifications_enabled boolean;
begin
  if new.notification_type <> 'account_registration' then return new; end if;
  select coalesce((select p.email_enabled or p.push_enabled from public.admin_notification_preferences p where p.notification_key='account_registration'),true) into notifications_enabled;
  if not notifications_enabled then return new; end if;
  select decrypted_secret into webhook_secret from vault.decrypted_secrets where name='OVR_BOOKING_WEBHOOK_SECRET' limit 1;
  select decrypted_secret into public_key from vault.decrypted_secrets where name='OVR_BOOKING_PUBLISHABLE_KEY' limit 1;
  if coalesce(webhook_secret,'')='' or coalesce(public_key,'')='' then raise warning 'OVR registration email secrets are not configured'; return new; end if;
  perform net.http_post(url:='https://wipiaowobcylrqqcpmlt.supabase.co/functions/v1/notify-account-registration',headers:=jsonb_build_object('Content-Type','application/json','apikey',public_key,'x-ovr-webhook-secret',webhook_secret),body:=jsonb_build_object('record',to_jsonb(new)),timeout_milliseconds:=10000);
  return new;
exception when others then raise warning 'OVR registration email dispatch failed: %',SQLSTATE; return new;
end;
$$;

create or replace function public.dispatch_myovr_booking_created_email()
returns trigger language plpgsql security definer set search_path = pg_catalog, public, net, vault as $$
declare webhook_secret text; public_key text; booking_snapshot jsonb; notifications_enabled boolean;
begin
  select coalesce((select p.email_enabled or p.push_enabled from public.admin_notification_preferences p where p.notification_key='customer_booking'),true) into notifications_enabled;
  if not notifications_enabled then return new; end if;
  select decrypted_secret into webhook_secret from vault.decrypted_secrets where name='OVR_BOOKING_WEBHOOK_SECRET' limit 1;
  select decrypted_secret into public_key from vault.decrypted_secrets where name='OVR_BOOKING_PUBLISHABLE_KEY' limit 1;
  if coalesce(webhook_secret,'')='' or coalesce(public_key,'')='' then raise warning 'OVR booking email secrets are not configured'; return new; end if;
  select to_jsonb(b) into booking_snapshot from public.customer_bookings b where b.id=new.booking_id;
  if booking_snapshot is null then raise warning 'OVR booking email snapshot was not available'; return new; end if;
  perform net.http_post(url:='https://wipiaowobcylrqqcpmlt.supabase.co/functions/v1/process-customer-booking-email',headers:=jsonb_build_object('Content-Type','application/json','apikey',public_key,'x-ovr-booking-secret',webhook_secret),body:=jsonb_build_object('bookingId',new.booking_id::text,'outboxId',new.id::text,'booking',booking_snapshot,'outbox',to_jsonb(new)),timeout_milliseconds:=10000);
  return new;
exception when others then raise warning 'OVR booking email dispatch failed: %',SQLSTATE; return new;
end;
$$;

create or replace function public.dispatch_ovrclub_service_request_email()
returns trigger language plpgsql security definer set search_path = pg_catalog, public, net, vault as $$
declare webhook_secret text; public_key text; business_snapshot jsonb; outbox_row public.ovrclub_service_request_email_outbox; notifications_enabled boolean;
begin
  select coalesce((select p.email_enabled or p.push_enabled from public.admin_notification_preferences p where p.notification_key='professional_service_request'),true) into notifications_enabled;
  if not notifications_enabled then return new; end if;
  select decrypted_secret into webhook_secret from vault.decrypted_secrets where name='OVR_BOOKING_WEBHOOK_SECRET' limit 1;
  select decrypted_secret into public_key from vault.decrypted_secrets where name='OVR_BOOKING_PUBLISHABLE_KEY' limit 1;
  if coalesce(webhook_secret,'')='' or coalesce(public_key,'')='' then raise warning 'OVR Club request email secrets are not configured'; return new; end if;
  insert into public.ovrclub_service_request_email_outbox(request_id) values(new.id) on conflict(request_id) do update set request_id=excluded.request_id returning * into outbox_row;
  select jsonb_build_object('name',b.name,'legal_name',b.legal_name,'siret',b.siret,'phone',b.phone,'address',b.address,'status',b.status) into business_snapshot from public.businesses b where b.id=new.business_id;
  perform net.http_post(url:='https://wipiaowobcylrqqcpmlt.supabase.co/functions/v1/notify-ovrclub-service-request',headers:=jsonb_build_object('Content-Type','application/json','apikey',public_key,'x-ovr-booking-secret',webhook_secret),body:=jsonb_build_object('request',to_jsonb(new),'business',coalesce(business_snapshot,'{}'::jsonb),'outbox',to_jsonb(outbox_row)),timeout_milliseconds:=10000);
  return new;
exception when others then raise warning 'OVR Club request email dispatch failed: %',SQLSTATE; return new;
end;
$$;

do $$ begin
  if exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='admin_notifications') then null;
  else execute 'alter publication supabase_realtime add table public.admin_notifications'; end if;
exception when undefined_object then null;
end $$;

commit;
notify pgrst,'reload schema';
