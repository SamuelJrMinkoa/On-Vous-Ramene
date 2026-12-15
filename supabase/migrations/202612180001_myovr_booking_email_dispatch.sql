-- Server-side delivery for My OVR booking and status-change emails.
-- Additive: does not modify existing bookings or email-outbox rows.
create or replace function public.dispatch_myovr_booking_created_email()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, net, vault
as $$
declare
  webhook_secret text;
  public_key text;
begin
  select decrypted_secret into webhook_secret
  from vault.decrypted_secrets
  where name = 'OVR_BOOKING_WEBHOOK_SECRET'
  limit 1;

  select decrypted_secret into public_key
  from vault.decrypted_secrets
  where name = 'OVR_BOOKING_PUBLISHABLE_KEY'
  limit 1;

  if coalesce(webhook_secret, '') = '' or coalesce(public_key, '') = '' then
    raise warning 'OVR booking email dispatch secrets are not configured in Supabase Vault';
    return new;
  end if;

  perform net.http_post(
    url := 'https://wipiaowobcylrqqcpmlt.supabase.co/functions/v1/process-customer-booking-email',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', public_key,
      'x-ovr-booking-secret', webhook_secret
    ),
    body := jsonb_build_object('bookingId', new.booking_id::text, 'outboxId', new.id::text),
    timeout_milliseconds := 5000
  );
  return new;
exception when others then
  -- Keep reservation creation available; the client dispatcher also retries with Resend idempotency.
  raise warning 'OVR booking email dispatch queue request failed: %', SQLSTATE;
  return new;
end;
$$;

revoke all on function public.dispatch_myovr_booking_created_email() from public, anon, authenticated;

drop trigger if exists customer_booking_email_dispatch_after_insert on public.customer_booking_email_outbox;
create trigger customer_booking_email_dispatch_after_insert
after insert on public.customer_booking_email_outbox
for each row execute function public.dispatch_myovr_booking_created_email();
