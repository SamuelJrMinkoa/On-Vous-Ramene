-- Add the selected vehicle registration to the immutable booking snapshot.
-- No existing bookings or vehicle records are changed by this migration.
begin;

create or replace function public.snapshot_myovr_booking_vehicle_registration()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  registration_value text;
begin
  if new.vehicle_id is null then
    return new;
  end if;
  if coalesce(new.vehicle_snapshot ->> 'registration', '') <> '' then
    return new;
  end if;

  select v.registration
    into registration_value
    from public.customer_vehicles as v
   where v.id = new.vehicle_id
     and v.user_id = new.user_id;

  if found then
    new.vehicle_snapshot := coalesce(new.vehicle_snapshot, '{}'::jsonb)
      || jsonb_build_object('registration', coalesce(registration_value, ''));
  end if;
  return new;
end;
$$;

revoke all on function public.snapshot_myovr_booking_vehicle_registration() from public, anon, authenticated;

do $$
begin
  if not exists (
    select 1
      from pg_trigger
     where tgname = 'customer_bookings_vehicle_registration_snapshot'
       and tgrelid = 'public.customer_bookings'::regclass
       and not tgisinternal
  ) then
    create trigger customer_bookings_vehicle_registration_snapshot
      before insert on public.customer_bookings
      for each row execute function public.snapshot_myovr_booking_vehicle_registration();
  end if;
end;
$$;

commit;
