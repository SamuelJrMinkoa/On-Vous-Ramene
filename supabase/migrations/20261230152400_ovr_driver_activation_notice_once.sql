begin;
create table ovr_driver_dispatch.activation_notice_dismissal(
 driver_id uuid primary key references auth.users(id) on delete cascade,
 dismissed_at timestamptz not null default now()
);
alter table ovr_driver_dispatch.activation_notice_dismissal enable row level security;
revoke all on ovr_driver_dispatch.activation_notice_dismissal from public,anon,authenticated,service_role;
create function public.ovr_driver_activation_notice_status() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare d uuid:=auth.uid();
begin
 if d is null or not coalesce(public.ovr_driver_secret_unlocked(),false)
    or not coalesce(ovr_driver_dispatch.driver_eligible(d),false)
    or not exists(select 1 from public.ovr_driver_profiles p where p.user_id=d and p.archived_at is null)
 then raise exception 'Profil chauffeur actif requis' using errcode='42501';end if;
 return jsonb_build_object('dismissed',exists(select 1 from ovr_driver_dispatch.activation_notice_dismissal n where n.driver_id=d));
end $$;
create function public.ovr_driver_dismiss_activation_notice() returns jsonb
language plpgsql security definer set search_path='' as $$
declare d uuid:=auth.uid();
begin
 perform public.ovr_driver_activation_notice_status();
 insert into ovr_driver_dispatch.activation_notice_dismissal(driver_id) values(d) on conflict(driver_id) do nothing;
 return jsonb_build_object('dismissed',true);
end $$;
revoke all on function public.ovr_driver_activation_notice_status(),public.ovr_driver_dismiss_activation_notice() from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_activation_notice_status(),public.ovr_driver_dismiss_activation_notice() to authenticated;
notify pgrst,'reload schema';
commit;
