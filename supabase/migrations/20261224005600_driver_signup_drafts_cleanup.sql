begin;
create index if not exists ovr_driver_signup_drafts_expiry_idx on public.ovr_driver_signup_drafts(expires_at);
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('ovr-driver-purge-expired-signup-drafts','15,45 * * * *',$job$select public.ovr_driver_purge_signup_drafts();$job$);
commit;
