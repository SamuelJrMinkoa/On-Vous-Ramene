-- Start the existing OVR Club questionnaire for any professional profile that
-- has not completed it yet, including accounts created before onboarding existed.
-- Completed rows are deliberately left untouched so the questionnaire never
-- reappears for a client who has already finished it.

create or replace function public.ensure_ovr_professional_onboarding()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  attached_business uuid;
begin
  if uid is null or not exists (
    select 1 from public.user_roles r
    where r.user_id = uid and r.role = 'professional'
  ) then
    raise exception 'Professional account required.' using errcode = '42501';
  end if;

  if not public.ovr_professional_aal_satisfied() then
    raise exception 'AAL2 verification is required to initialize professional onboarding.' using errcode = '42501';
  end if;

  select b.id into attached_business
  from public.businesses b
  where b.owner_id = uid;

  insert into public.professional_onboarding(user_id, business_id)
  values (uid, attached_business)
  on conflict (user_id) do update
    set business_id = coalesce(public.professional_onboarding.business_id, excluded.business_id),
        updated_at = case
          when public.professional_onboarding.status = 'completed'
            then public.professional_onboarding.updated_at
          else now()
        end;
end;
$$;

revoke all on function public.ensure_ovr_professional_onboarding() from public, anon;
grant execute on function public.ensure_ovr_professional_onboarding() to authenticated;
