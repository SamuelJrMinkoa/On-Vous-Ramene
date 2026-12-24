begin;
create schema if not exists ovr_driver_dispatch;
revoke all on schema ovr_driver_dispatch from public, anon, authenticated, service_role;
create table ovr_driver_dispatch.responses (
 booking_id uuid not null references public.customer_bookings(id) on delete cascade,
 driver_id uuid not null references auth.users(id) on delete cascade,
 decision text not null check (decision in ('accepted','rejected')),
 decided_at timestamptz not null default now(),
 primary key (booking_id, driver_id)
);
alter table ovr_driver_dispatch.responses enable row level security;
revoke all on ovr_driver_dispatch.responses from public, anon, authenticated, service_role;
create unique index ovr_dispatch_one_driver on ovr_driver_dispatch.responses(booking_id) where decision='accepted';
create index ovr_dispatch_driver_history on ovr_driver_dispatch.responses(driver_id, decided_at desc);
create index ovr_dispatch_booking_open_pickup_idx on public.customer_bookings(pickup_at,id)
 where status in ('pending_validation','under_review','accepted');
-- Same eligibility gate for the inbox, its writes and any later email queue claim.
create function ovr_driver_dispatch.driver_eligible(p_driver_id uuid)
returns boolean language sql stable set search_path='' as $$
 select exists (
    select 1 from public.ovr_driver_profiles p join auth.users u on u.id=p.user_id
    where p.user_id=p_driver_id and p.state='active' and p.photo_status='approved'
       and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now())
 );
$$;
revoke all on function ovr_driver_dispatch.driver_eligible(uuid) from public,anon,authenticated,service_role;

create function public.ovr_driver_myovr_requests() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_driver uuid:=auth.uid();
begin
 if not coalesce(public.ovr_driver_secret_unlocked(),false)
    or not ovr_driver_dispatch.driver_eligible(v_driver) then
   raise exception 'Profil chauffeur actif requis' using errcode='42501';
 end if;
 return (
   select coalesce(jsonb_agg(to_jsonb(d) order by d.pickup_at,d.booking_id),'[]'::jsonb)
   from (
     select b.id as booking_id,b.reservation_number,b.pickup_at,b.origin_label,b.destination_label,b.service_type,
            b.status as booking_status,case when i.decision='accepted' then 'accepted' else 'available' end as state
     from public.customer_bookings b
     left join ovr_driver_dispatch.responses i on i.booking_id=b.id and i.driver_id=v_driver
     where b.pickup_at>now() and b.status in ('pending_validation','under_review','accepted')
       and coalesce(i.decision,'')<>'rejected'
       and not exists(select 1 from ovr_driver_dispatch.responses r
        where r.booking_id=b.id and r.decision='accepted' and r.driver_id<>v_driver)
     order by b.pickup_at,b.id
     limit 100
   ) d
 );
end $$;

create function public.ovr_driver_respond_myovr_request(p_booking_id uuid,p_decision text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_driver uuid:=auth.uid(); v_status text; v_pickup timestamptz; v_winner uuid; v_previous text;
begin
 if p_decision is null or p_decision not in ('accept','reject') then
   raise exception 'Choix de réponse invalide' using errcode='22023';
 end if;
 if not coalesce(public.ovr_driver_secret_unlocked(),false)
    or not ovr_driver_dispatch.driver_eligible(v_driver) then
   raise exception 'Profil chauffeur actif requis' using errcode='42501';
 end if;
 -- Serializes two drivers' decisions and updates to the booking itself.
 select status,pickup_at into v_status,v_pickup from public.customer_bookings where id=p_booking_id for update;
 if not found or v_status not in ('pending_validation','under_review','accepted')
    or v_pickup<=clock_timestamp() then return jsonb_build_object('state','unavailable'); end if;
 -- Recheck after acquiring the booking lock; a photo rejection or suspension
 -- committed while waiting must deny the response.
 perform 1 from public.ovr_driver_profiles where user_id=v_driver and state='active' and photo_status='approved' for share;
 if not found or not ovr_driver_dispatch.driver_eligible(v_driver)
    or not coalesce(public.ovr_driver_secret_unlocked(),false) then
   raise exception 'Profil chauffeur actif requis' using errcode='42501';
 end if;
 select driver_id into v_winner from ovr_driver_dispatch.responses where booking_id=p_booking_id and decision='accepted';
 if v_winner is not null then
   return jsonb_build_object('state',case when v_winner=v_driver and p_decision='accept' then 'accepted' else 'unavailable' end);
 end if;
 select decision into v_previous from ovr_driver_dispatch.responses where booking_id=p_booking_id and driver_id=v_driver;
 if v_previous='rejected' then
   return jsonb_build_object('state',case when p_decision='reject' then 'rejected' else 'unavailable' end);
 end if;
 v_status:=case when p_decision='accept' then 'accepted' else 'rejected' end;
 insert into ovr_driver_dispatch.responses(booking_id,driver_id,decision) values(p_booking_id,v_driver,v_status);
 -- Never change the customer booking's status or send a client email here.
 return jsonb_build_object('state',v_status);
end $$;

create function public.ovr_admin_myovr_driver_responses(p_booking_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not coalesce(public.is_ovr_admin(),false) then
   raise exception 'Accès administrateur requis' using errcode='42501';
 end if;
 return(
   select coalesce(jsonb_agg(jsonb_build_object(
      'driver_id',r.driver_id,'first_name',p.first_name,'last_name',p.last_name,
      'driver_active',ovr_driver_dispatch.driver_eligible(r.driver_id),
      'state',r.decision,'decided_at',r.decided_at
   ) order by (r.decision='accepted') desc,r.decided_at desc),'[]'::jsonb)
   from ovr_driver_dispatch.responses r join public.ovr_driver_profiles p on p.user_id=r.driver_id
   where r.booking_id=p_booking_id
 );
end $$;
revoke all on function public.ovr_driver_myovr_requests(),public.ovr_driver_respond_myovr_request(uuid,text),
 public.ovr_admin_myovr_driver_responses(uuid) from public,anon,authenticated,service_role;
grant execute on function public.ovr_driver_myovr_requests(),public.ovr_driver_respond_myovr_request(uuid,text),
 public.ovr_admin_myovr_driver_responses(uuid) to authenticated;
commit;
