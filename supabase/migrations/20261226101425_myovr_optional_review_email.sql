begin;
alter table public.customer_booking_email_outbox
  drop constraint if exists customer_booking_email_outbox_delivery_status_check;
alter table public.customer_booking_email_outbox
  add constraint customer_booking_email_outbox_delivery_status_check
  check (delivery_status in ('pending','sent','failed','skipped'));
commit;
