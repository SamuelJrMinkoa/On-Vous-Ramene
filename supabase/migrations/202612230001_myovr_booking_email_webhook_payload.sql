-- The signed booking-email webhook validates immutable booking and outbox
-- snapshots. Include those snapshots when dispatching from the outbox trigger.
begin;

create or replace function public.dispatch_myovr_booking_created_email()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, net, vault
as $$
declare
  webhook_secret text;
  public_key text;
  booking_snapshot jsonb;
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

  select to_jsonb(b) into booking_snapshot
  from public.customer_bookings b
  where b.id = new.booking_id;

  if booking_snapshot is null then
    raise warning 'OVR booking email dispatch could not load booking snapshot';
    return new;
  end if;

  perform net.http_post(
    url := 'https://wipiaowobcylrqqcpmlt.supabase.co/functions/v1/process-customer-booking-email',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', public_key,
      'x-ovr-booking-secret', webhook_secret
    ),
    body := jsonb_build_object(
      'bookingId', new.booking_id::text,
      'outboxId', new.id::text,
      'booking', booking_snapshot,
      'outbox', to_jsonb(new)
    ),
    timeout_milliseconds := 10000
  );
  return new;
exception when others then
  raise warning 'OVR booking email dispatch queue request failed: %', SQLSTATE;
  return new;
end;
$$;

commit;
