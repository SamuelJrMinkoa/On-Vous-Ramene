-- Dispatch newly recorded OVR account-registration admin notifications to the
-- existing authenticated Resend edge function. No account data is modified.
create or replace function public.dispatch_ovr_account_registration_email()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, net, vault
as $$
declare
  webhook_secret text;
  public_key text;
begin
  if new.notification_type <> 'account_registration' then return new; end if;
  select decrypted_secret into webhook_secret from vault.decrypted_secrets where name = 'OVR_BOOKING_WEBHOOK_SECRET' limit 1;
  select decrypted_secret into public_key from vault.decrypted_secrets where name = 'OVR_BOOKING_PUBLISHABLE_KEY' limit 1;
  if coalesce(webhook_secret, '') = '' or coalesce(public_key, '') = '' then
    raise warning 'OVR registration email dispatch secrets are not configured in Supabase Vault';
    return new;
  end if;
  perform net.http_post(
    url := 'https://wipiaowobcylrqqcpmlt.supabase.co/functions/v1/notify-account-registration',
    headers := jsonb_build_object('Content-Type','application/json','apikey',public_key,'x-ovr-webhook-secret',webhook_secret),
    body := jsonb_build_object('record', to_jsonb(new)),
    timeout_milliseconds := 10000
  );
  return new;
exception when others then
  raise warning 'OVR registration email dispatch request failed: %', SQLSTATE;
  return new;
end;
$$;
revoke all on function public.dispatch_ovr_account_registration_email() from public, anon, authenticated;
drop trigger if exists admin_notifications_ovr_registration_email on public.admin_notifications;
create trigger admin_notifications_ovr_registration_email after insert on public.admin_notifications
for each row when (new.notification_type = 'account_registration')
execute function public.dispatch_ovr_account_registration_email();

