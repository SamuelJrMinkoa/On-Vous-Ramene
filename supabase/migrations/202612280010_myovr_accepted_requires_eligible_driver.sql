begin;
set local lock_timeout = '5s';

-- Check only entry into acceptance. Historical accepted rows are untouched,
-- including when unrelated fields are edited or status is set to accepted again.
create function ovr_driver_dispatch.require_eligible_assignee_for_acceptance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  assigned_driver uuid;
begin
  if new.status is distinct from 'accepted' then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if old.status is not distinct from new.status then
      return new;
    end if;
  end if;

  -- UPDATE/dispatch use the same booking row lock. Lock the winning response
  -- and its profile too so a concurrent deletion/suspension/photo decision
  -- cannot invalidate the driver until this acceptance transaction commits.
  select r.driver_id into assigned_driver
  from ovr_driver_dispatch.responses r
  join public.ovr_driver_profiles p on p.user_id = r.driver_id
  join storage.objects o on o.bucket_id = 'ovr-driver-portraits'
    and o.name = r.driver_id::text || '/portrait.jpg' and o.owner_id = r.driver_id::text
  where r.booking_id = new.id and r.decision = 'accepted'
    and p.state = 'active' and p.photo_status = 'approved' and p.archived_at is null
  for share of r, p, o;

  if assigned_driver is null or not coalesce(ovr_driver_dispatch.driver_eligible(assigned_driver), false) then
    raise exception 'Attribuez un chauffeur actif dont le portrait est validé avant d’accepter cette réservation.'
      using errcode = '23514', constraint = 'ovr_myovr_accept_requires_driver';
  end if;
  return new;
end;
$$;
revoke all on function ovr_driver_dispatch.require_eligible_assignee_for_acceptance()
from public, anon, authenticated, service_role;

create trigger ovr_myovr_accept_requires_driver
before insert or update of status on public.customer_bookings
for each row execute function ovr_driver_dispatch.require_eligible_assignee_for_acceptance();

commit;
