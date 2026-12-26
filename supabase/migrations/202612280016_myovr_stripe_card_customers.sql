begin;
create table public.myovr_stripe_card_customers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  stripe_customer_id text not null unique check (stripe_customer_id ~ '^cus_[A-Za-z0-9]+$'),
  created_at timestamptz not null default now()
);
alter table public.myovr_stripe_card_customers enable row level security;
revoke all on table public.myovr_stripe_card_customers from public, anon, authenticated, service_role;
grant select, insert on table public.myovr_stripe_card_customers to service_role;
commit;
