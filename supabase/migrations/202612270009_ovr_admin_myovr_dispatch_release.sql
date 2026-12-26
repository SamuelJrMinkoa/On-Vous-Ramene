begin;


alter table ovr_driver_dispatch.responses
  add column assignment_source text not null default 'driver' check (assignment_source in ('driver','admin')),
  add column assigned_by uuid references auth.users(id) on delete set null;
alter table ovr_driver_dispatch.responses add constraint ovr_dispatch_admin_only_assign
  check (assignment_source<>'admin' or decision='accepted');

create function public.ovr_admin_myovr_assignment_options(p_booking_id uuid)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare b public.customer_bookings; winner jsonb;
begin
 if auth.uid() is null or not coalesce(public.is_ovr_admin(),false) then
  raise exception 'Accès administrateur requis' using errcode='42501';
 end if;
 select * into b from public.customer_bookings where id=p_booking_id;
 if not found then return jsonb_build_object('state','unavailable'); end if;
 select jsonb_build_object('driver_id',r.driver_id,'name',coalesce(nullif(btrim(concat_ws(' ',p.first_name,p.last_name)),''),'Chauffeur OVR'),
  'source',r.assignment_source,'active',ovr_driver_dispatch.driver_eligible(r.driver_id)) into winner
 from ovr_driver_dispatch.responses r left join public.ovr_driver_profiles p on p.user_id=r.driver_id
 where r.booking_id=b.id and r.decision='accepted';
 if winner is not null then return jsonb_build_object('state','assigned','driver',winner); end if;
 if b.pickup_at is null or b.pickup_at<=now() or b.status not in ('pending_validation','under_review','accepted') then
  return jsonb_build_object('state','unavailable');
 end if;
 return jsonb_build_object('state','available','drivers',(
  select coalesce(jsonb_agg(jsonb_build_object('driver_id',p.user_id,
   'name',coalesce(nullif(btrim(concat_ws(' ',p.first_name,p.last_name)),''),'Chauffeur OVR'))
   order by p.first_name,p.last_name,p.user_id),'[]'::jsonb)
  from public.ovr_driver_profiles p where p.state='active' and p.photo_status='approved'
   and ovr_driver_dispatch.driver_eligible(p.user_id)
   and not exists(select 1 from ovr_driver_dispatch.responses r where r.booking_id=b.id and r.driver_id=p.user_id and r.decision='rejected')
 ));
end $$;

create function public.ovr_admin_assign_myovr_driver(p_booking_id uuid,p_driver_id uuid)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare actor uuid:=auth.uid(); b public.customer_bookings; winner uuid;
begin
 if actor is null or not coalesce(public.is_ovr_admin(),false) then
  raise exception 'Accès administrateur requis' using errcode='42501';
 end if;
 -- The chauffeur acceptance RPC takes exactly this same lock. The existing partial
 -- unique index provides a second protection against two assignments to one booking.
 select * into b from public.customer_bookings where id=p_booking_id for update;
 if not found or b.pickup_at is null or b.pickup_at<=clock_timestamp()
    or b.status not in ('pending_validation','under_review','accepted') then
  return jsonb_build_object('state','unavailable');
 end if;
 select driver_id into winner from ovr_driver_dispatch.responses where booking_id=b.id and decision='accepted';
 if winner is not null then
  return jsonb_build_object('state',case when winner=p_driver_id then 'assigned' else 'conflict' end);
 end if;
 perform 1 from public.ovr_driver_profiles where user_id=p_driver_id and state='active' and photo_status='approved' for share;
 if not found or not coalesce(ovr_driver_dispatch.driver_eligible(p_driver_id),false) then
  return jsonb_build_object('state','driver_ineligible');
 end if;
 if exists(select 1 from ovr_driver_dispatch.responses where booking_id=b.id and driver_id=p_driver_id and decision='rejected') then
  return jsonb_build_object('state','driver_declined');
 end if;
 insert into ovr_driver_dispatch.responses(booking_id,driver_id,decision,assignment_source,assigned_by)
 values(b.id,p_driver_id,'accepted','admin',actor);
 return jsonb_build_object('state','assigned');
end $$;

revoke all on function public.ovr_admin_myovr_assignment_options(uuid),public.ovr_admin_assign_myovr_driver(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.ovr_admin_myovr_assignment_options(uuid),public.ovr_admin_assign_myovr_driver(uuid,uuid) to authenticated;

create or replace function public.ovr_admin_myovr_driver_responses(p_booking_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not coalesce(public.is_ovr_admin(),false) then
   raise exception 'Accès administrateur requis' using errcode='42501';
 end if;
 return(
   select coalesce(jsonb_agg(jsonb_build_object(
      'driver_id',r.driver_id,'first_name',p.first_name,'last_name',p.last_name,
      'driver_active',ovr_driver_dispatch.driver_eligible(r.driver_id),
      'state',r.decision,'decided_at',r.decided_at,'assigned_by_admin',r.assignment_source='admin'
   ) order by (r.decision='accepted') desc,r.decided_at desc),'[]'::jsonb)
   from ovr_driver_dispatch.responses r join public.ovr_driver_profiles p on p.user_id=r.driver_id
   where r.booking_id=p_booking_id
 );
end $$;
notify pgrst,'reload schema';



-- Change signal only: never replicate booking details, customer identifiers, or prices.
create table public.ovr_driver_inbox_signal (
  id boolean primary key default true check (id),
  revision bigint not null default 0
);
insert into public.ovr_driver_inbox_signal(id) values (true);
alter table public.ovr_driver_inbox_signal enable row level security;
revoke all on public.ovr_driver_inbox_signal from public,anon,authenticated;
grant select on public.ovr_driver_inbox_signal to authenticated;

create function public.ovr_driver_inbox_signal_allowed()
returns boolean language sql stable security definer set search_path=''
as $$
 select coalesce(public.ovr_driver_secret_unlocked(),false)
   and coalesce(ovr_driver_dispatch.driver_eligible(auth.uid()),false);
$$;
revoke all on function public.ovr_driver_inbox_signal_allowed() from public,anon;
grant execute on function public.ovr_driver_inbox_signal_allowed() to authenticated;
create policy ovr_driver_inbox_signal_select on public.ovr_driver_inbox_signal
for select to authenticated using ((select public.ovr_driver_inbox_signal_allowed()));

create function ovr_driver_dispatch.bump_inbox_signal()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
 -- The wake signal is never allowed to stop a reservation from being recorded.
 update public.ovr_driver_inbox_signal set revision=revision+1 where id;
 return new;
exception when others then
 raise warning 'OVR driver inbox signal unavailable (%)',SQLSTATE;
 return new;
end;
$$;
revoke all on function ovr_driver_dispatch.bump_inbox_signal() from public,anon,authenticated,service_role;
create trigger ovr_driver_inbox_new_booking
after insert on public.customer_bookings
for each row when (new.status in ('pending_validation','under_review','accepted') and new.pickup_at>now())
execute function ovr_driver_dispatch.bump_inbox_signal();
create trigger ovr_driver_inbox_changed_booking
after update of status,pickup_at,distance_meters,duration_seconds on public.customer_bookings
for each row when ((
  old.status in ('pending_validation','under_review','accepted') or new.status in ('pending_validation','under_review','accepted')
) and (old.status,old.pickup_at,old.distance_meters,old.duration_seconds) is distinct from
(new.status,new.pickup_at,new.distance_meters,new.duration_seconds))
execute function ovr_driver_dispatch.bump_inbox_signal();
create trigger ovr_driver_inbox_choice
after insert on ovr_driver_dispatch.responses
for each row when (new.decision='accepted')
execute function ovr_driver_dispatch.bump_inbox_signal();

do $rt$
begin
 if exists (select 1 from pg_catalog.pg_publication p where p.pubname='supabase_realtime' and not p.puballtables)
    and not exists (select 1 from pg_catalog.pg_publication_tables p where p.pubname='supabase_realtime'
      and p.schemaname='public' and p.tablename='ovr_driver_inbox_signal') then
  execute 'alter publication supabase_realtime add table public.ovr_driver_inbox_signal';
 end if;
end;
$rt$;

create or replace function public.ovr_driver_myovr_requests() returns jsonb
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
            b.status as booking_status,b.distance_meters,b.duration_seconds,b.created_at,case when i.decision='accepted' then 'accepted' else 'available' end as state,
            coalesce(i.assignment_source='admin',false) as assigned_by_admin
     from public.customer_bookings b
     left join ovr_driver_dispatch.responses i on i.booking_id=b.id and i.driver_id=v_driver
     where b.pickup_at>now() and b.status in ('pending_validation','under_review','accepted')
       and coalesce(i.decision,'')<>'rejected'
       and not exists(select 1 from ovr_driver_dispatch.responses r
        where r.booking_id=b.id and r.decision='accepted' and r.driver_id<>v_driver)
     order by b.pickup_at,b.id limit 100
   ) d
 );
end $$;

notify pgrst,'reload schema';

commit;
