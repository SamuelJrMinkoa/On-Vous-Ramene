-- Read-only authenticated quote preflight for My OVR.
-- Uses the same current bands as create_my_ovr_booking and stores no data.
begin;

create or replace function public.quote_my_ovr_booking(
  p_service_type text,
  p_duration_seconds integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  price integer;
begin
  if auth.uid() is null or auth.role() <> 'authenticated' then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.user_roles where user_id = auth.uid() and role = 'customer') then
    raise exception 'My OVR customer account required.' using errcode = '42501';
  end if;
  if p_service_type not in ('personal_return', 'vehicle_only') then
    raise exception 'Service type is invalid.' using errcode = '22023';
  end if;

  if p_duration_seconds is null or p_duration_seconds < 1 or p_duration_seconds >= 3000 then
    return jsonb_build_object('eligible', false, 'duration_seconds', p_duration_seconds, 'estimated_price_cents', null);
  end if;

  if p_service_type = 'vehicle_only' then
    price := null;
  elsif p_duration_seconds < 900 then
    price := 1490;
  elsif p_duration_seconds <= 1200 then
    price := 2490;
  elsif p_duration_seconds <= 1740 then
    price := 3990;
  else
    price := 6900;
  end if;

  return jsonb_build_object('eligible', true, 'duration_seconds', p_duration_seconds, 'estimated_price_cents', price);
end;
$$;

revoke all on function public.quote_my_ovr_booking(text, integer) from public, anon;
grant execute on function public.quote_my_ovr_booking(text, integer) to authenticated;

commit;
