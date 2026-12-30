begin;
set local lock_timeout='5s';
create table ovr_driver_dispatch.customer_live_portrait_consent (
 user_id uuid primary key references public.profiles(id) on delete cascade,
 enabled boolean not null default false,
 changed_at timestamptz not null default clock_timestamp()
);
alter table ovr_driver_dispatch.customer_live_portrait_consent enable row level security;
revoke all on ovr_driver_dispatch.customer_live_portrait_consent from public,anon,authenticated;
create function public.myovr_live_portrait_consent(p_enabled boolean default null) returns boolean
language plpgsql security definer set search_path='' as $$
declare d uuid:=auth.uid();result boolean;
begin
 if d is null or not exists(select 1 from public.profiles p join public.user_roles u on u.user_id=p.id and u.role='customer' where p.id=d and p.account_status='active') then raise exception 'Accès myOVR requis' using errcode='42501';end if;
 if p_enabled is not null then
  insert into ovr_driver_dispatch.customer_live_portrait_consent(user_id,enabled) values(d,p_enabled)
  on conflict(user_id) do update set enabled=excluded.enabled,changed_at=clock_timestamp();
 end if;
 select enabled into result from ovr_driver_dispatch.customer_live_portrait_consent where user_id=d;
 return coalesce(result,false);
end $$;
revoke all on function public.myovr_live_portrait_consent(boolean) from public,anon,authenticated;
grant execute on function public.myovr_live_portrait_consent(boolean) to authenticated;
CREATE OR REPLACE FUNCTION public.ovr_driver_myovr_requests()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_driver uuid:=auth.uid();
begin
 if v_driver is null or not coalesce(public.ovr_driver_secret_unlocked(),false)
    or not ovr_driver_dispatch.driver_eligible(v_driver) then
   raise exception 'Profil chauffeur actif requis' using errcode='42501';
 end if;
 return (
   select coalesce(jsonb_agg(to_jsonb(d) order by d.pickup_at,d.booking_id),'[]'::jsonb)
   from (
     select b.id as booking_id,b.reservation_number,b.pickup_at,b.origin_label,b.destination_label,b.service_type,
       b.status as booking_status,b.distance_meters,b.duration_seconds,b.created_at,
       case when i.decision='accepted' then 'accepted' else 'available' end as state,
       coalesce(i.assignment_source='admin',false) as assigned_by_admin,'myovr'::text as source,
       (select p.avatar_path from public.profiles p join ovr_driver_dispatch.customer_live_portrait_consent c on c.user_id=p.id and c.enabled where p.id=b.user_id and p.account_status='active' and p.avatar_path ~ ('^'||p.id::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|png|webp)$')) as customer_avatar_path
     from public.customer_bookings b
     left join ovr_driver_dispatch.responses i on i.booking_id=b.id and i.driver_id=v_driver
     where ((i.decision='accepted' and b.status in ('accepted','in_progress')) or (b.pickup_at>now() and b.status in ('pending_validation','under_review','accepted')))
       and coalesce(i.decision,'')<>'rejected'
       and not exists(select 1 from ovr_driver_dispatch.responses r
         where r.booking_id=b.id and r.decision='accepted' and r.driver_id<>v_driver)
       and (i.decision='accepted' or (
         b.status in ('pending_validation','under_review') and b.user_id<>v_driver
         and ovr_driver_dispatch.dispatch_ready_driver(v_driver)
         and ovr_driver_dispatch.auto_paid_booking(b.id)
         and not ovr_driver_dispatch.driver_schedule_conflict(v_driver,b.id,b.pickup_at,b.duration_seconds)
       ))
     order by b.pickup_at,b.id limit 100
   ) d
 );
end $function$

;
create function public.ovr_driver_live_avatar_visible(p_path text) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare d uuid:=auth.uid();
begin
 if d is null or not coalesce(public.ovr_driver_secret_unlocked(),false) or not coalesce(ovr_driver_dispatch.driver_eligible(d),false) then return false;end if;
 return exists(select 1 from jsonb_array_elements(public.ovr_driver_myovr_requests()) row where row->>'customer_avatar_path'=p_path);
end $$;
revoke all on function public.ovr_driver_live_avatar_visible(text) from public,anon,authenticated;
grant execute on function public.ovr_driver_live_avatar_visible(text) to authenticated;
-- Permit authenticated photo retrieval only, not URL signing or listing.
create policy ovr_live_portrait_authenticated_read on storage.objects for select to authenticated
using(bucket_id='my-ovr-avatars' and storage.allow_any_operation(array['object.get_authenticated','object.get_authenticated_info']) and public.ovr_driver_live_avatar_visible(name));
notify pgrst,'reload schema';
commit;
