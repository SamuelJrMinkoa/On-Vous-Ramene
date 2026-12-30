begin;
set local lock_timeout='5s';
create table ovr_driver_dispatch.trip_inspections (
 booking_id uuid not null references public.customer_bookings(id) on delete cascade,
 driver_id uuid not null references public.ovr_driver_profiles(user_id) on delete cascade,
 stage text not null check(stage in ('pickup_photos','in_progress','return_photos','ready_to_close','completed')),
 confirmed_details jsonb not null,
 confirmed_at timestamptz not null default clock_timestamp(),
 before_photos jsonb, started_at timestamptz,
 arrived_at timestamptz, incident text, investigation_requested boolean,
 after_photos jsonb, after_validated_at timestamptz, completed_at timestamptz,
 primary key(booking_id,driver_id)
);
alter table ovr_driver_dispatch.trip_inspections enable row level security;
revoke all on ovr_driver_dispatch.trip_inspections from public,anon,authenticated;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('ovr-trip-inspections','ovr-trip-inspections',false,5242880,array['image/jpeg']);

create function public.ovr_trip_inspection_can_upload(p_path text) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare a text[]:=string_to_array(p_path,'/'); d uuid:=auth.uid();
begin
 if d is null or array_length(a,1)<>5 or a[1]<>d::text or a[2]!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or a[3] not in ('before','after') or a[4] not in ('front','rear','left','right','dashboard') or a[5]!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$' or not coalesce(public.ovr_driver_secret_unlocked(),false) or not coalesce(ovr_driver_dispatch.driver_eligible(d),false) then return false;end if;
 return exists(select 1 from ovr_driver_dispatch.trip_inspections i join public.customer_bookings b on b.id=i.booking_id join ovr_driver_dispatch.responses r on r.booking_id=b.id and r.driver_id=d and r.decision='accepted'
 where i.booking_id=a[2]::uuid and i.driver_id=d and ((a[3]='before' and i.stage='pickup_photos' and b.status='accepted') or (a[3]='after' and i.stage='return_photos' and b.status='in_progress')))
 and (select count(*) from storage.objects o where o.bucket_id='ovr-trip-inspections' and o.name like a[1]||'/'||a[2]||'/'||a[3]||'/'||a[4]||'/%')<8;
end $$;
create function public.ovr_trip_inspection_can_read(p_path text) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare a text[]:=string_to_array(p_path,'/'); d uuid:=auth.uid();
begin
 if d is null or array_length(a,1)<>5 or a[2]!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or a[1]!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false;end if;
 if public.is_ovr_admin() then return exists(select 1 from ovr_driver_dispatch.trip_inspections i where i.booking_id=a[2]::uuid and i.driver_id=a[1]::uuid and ((i.before_photos->>a[4])=p_path or (i.after_photos->>a[4])=p_path));end if;
 return a[1]=d::text and coalesce(public.ovr_driver_secret_unlocked(),false) and coalesce(ovr_driver_dispatch.driver_eligible(d),false)
 and exists(select 1 from ovr_driver_dispatch.responses r where r.booking_id=a[2]::uuid and r.driver_id=d and r.decision='accepted');
end $$;
revoke all on function public.ovr_trip_inspection_can_upload(text),public.ovr_trip_inspection_can_read(text) from public,anon,authenticated;
grant execute on function public.ovr_trip_inspection_can_upload(text),public.ovr_trip_inspection_can_read(text) to authenticated;
create policy ovr_trip_upload on storage.objects for insert to authenticated with check(bucket_id='ovr-trip-inspections' and public.ovr_trip_inspection_can_upload(name));
create policy ovr_trip_read on storage.objects for select to authenticated using(bucket_id='ovr-trip-inspections' and public.ovr_trip_inspection_can_read(name));
create policy ovr_trip_upload_guard on storage.objects as restrictive for insert to authenticated with check(bucket_id<>'ovr-trip-inspections' or public.ovr_trip_inspection_can_upload(name));
create policy ovr_trip_read_guard on storage.objects as restrictive for select to authenticated using(bucket_id<>'ovr-trip-inspections' or public.ovr_trip_inspection_can_read(name));
create policy ovr_trip_anon_upload_guard on storage.objects as restrictive for insert to anon with check(bucket_id<>'ovr-trip-inspections');
create policy ovr_trip_anon_read_guard on storage.objects as restrictive for select to anon using(bucket_id<>'ovr-trip-inspections');
create policy ovr_trip_update_guard on storage.objects as restrictive for update to authenticated,anon using(bucket_id<>'ovr-trip-inspections') with check(bucket_id<>'ovr-trip-inspections');
create policy ovr_trip_delete_guard on storage.objects as restrictive for delete to authenticated,anon using(bucket_id<>'ovr-trip-inspections');

create function public.ovr_driver_trip_inspection(p_booking_id uuid,p_action text default 'read',p_payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare d uuid:=auth.uid(); b public.customer_bookings; i ovr_driver_dispatch.trip_inspections; details jsonb; files jsonb; phase text; slot text; path text; prefix text; incident_text text; investigation boolean; pending jsonb; t timestamptz;
begin
 if d is null or not coalesce(public.ovr_driver_secret_unlocked(),false) or not coalesce(ovr_driver_dispatch.driver_eligible(d),false) then raise exception 'Profil chauffeur actif requis' using errcode='42501';end if;
 select * into b from public.customer_bookings x where x.id=p_booking_id and x.status in ('accepted','in_progress','completed') and exists(select 1 from ovr_driver_dispatch.responses r where r.booking_id=x.id and r.driver_id=d and r.decision='accepted') for update;
 if not found then raise exception 'Réservation indisponible' using errcode='42501';end if;
 perform 1 from ovr_driver_dispatch.responses r where r.booking_id=b.id and r.driver_id=d and r.decision='accepted' for share;
 if not found then raise exception 'Réservation indisponible' using errcode='42501';end if;
 select * into i from ovr_driver_dispatch.trip_inspections where booking_id=b.id and driver_id=d for update;
 details:=jsonb_build_object('booking_id',b.id,'reference',b.reservation_number,'first_name',coalesce(nullif(btrim(b.customer_first_name),''),'Non renseigné'),'origin',b.origin_label,'destination',b.destination_label,'pickup_at',b.pickup_at,'service_type',b.service_type);
 if p_action='confirm' then
  if i.stage is null then
   if b.status<>'accepted' or p_payload->'confirmed' is distinct from 'true'::jsonb or p_payload->'details' is distinct from details or coalesce(nullif(btrim(b.customer_first_name),''),'')='' then raise exception 'Informations à confirmer de nouveau' using errcode='22023';end if;
   insert into ovr_driver_dispatch.trip_inspections(booking_id,driver_id,stage,confirmed_details) values(b.id,d,'pickup_photos',details) returning * into i;
  elsif i.stage='pickup_photos' and i.confirmed_details is distinct from details then
   if b.status<>'accepted' or p_payload->'confirmed' is distinct from 'true'::jsonb or p_payload->'details' is distinct from details then raise exception 'Informations à confirmer de nouveau';end if;
   update ovr_driver_dispatch.trip_inspections set confirmed_details=details,confirmed_at=clock_timestamp() where booking_id=b.id and driver_id=d returning * into i;
  elsif i.stage<>'pickup_photos' then raise exception 'Étape déjà confirmée';end if;
 elsif p_action in ('start','validate_return') then
  if p_action='start' and i.stage='in_progress' then return jsonb_build_object('stage',i.stage,'details',details,'started_at',i.started_at);end if;
  if p_action='validate_return' and i.stage='ready_to_close' then return jsonb_build_object('stage',i.stage,'details',details,'arrived_at',i.arrived_at);end if;
  if p_action='start' and i.stage='pickup_photos' and b.status='accepted' and i.confirmed_details=details then phase:='before';t:=i.confirmed_at;
  elsif p_action='validate_return' and i.stage='return_photos' and b.status='in_progress' then phase:='after';t:=i.arrived_at;
  else raise exception 'Étape indisponible';end if;
  files:=p_payload->'photos';
  if jsonb_typeof(files) is distinct from 'object' or (select count(*) from jsonb_object_keys(files))<>5 then raise exception 'Les cinq photos sont obligatoires' using errcode='22023';end if;
  foreach slot in array array['front','rear','left','right','dashboard'] loop
   path:=files->>slot;
   prefix:=d::text||'/'||b.id::text||'/'||phase||'/'||slot||'/';
   if path is null or left(path,length(prefix))<>prefix or substr(path,length(prefix)+1)!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$' or not exists(select 1 from storage.objects o where o.bucket_id='ovr-trip-inspections' and o.name=path and o.created_at>=t and o.metadata->>'mimetype'='image/jpeg' and case when o.metadata->>'size'~'^[0-9]{1,8}$' then (o.metadata->>'size')::integer between 1 and 5242880 else false end) then raise exception 'Photo manquante ou invalide : %',slot using errcode='22023';end if;
  end loop;
  if phase='before' then
   update ovr_driver_dispatch.trip_inspections set stage='in_progress',before_photos=files,started_at=clock_timestamp() where booking_id=b.id and driver_id=d returning * into i;
   update public.customer_bookings set status='in_progress',updated_at=now() where id=b.id;
   insert into public.customer_booking_status_history(booking_id,actor_user_id,status,reason) values(b.id,d,'in_progress','Contrôles de prise en charge validés');
  else update ovr_driver_dispatch.trip_inspections set stage='ready_to_close',after_photos=files,after_validated_at=clock_timestamp() where booking_id=b.id and driver_id=d returning * into i;
  end if;
 elsif p_action='arrival' then
  if i.stage='return_photos' then return jsonb_build_object('stage',i.stage,'details',details,'arrived_at',i.arrived_at);end if;
  if i.stage is distinct from 'in_progress' or b.status<>'in_progress' or p_payload->'safe' is distinct from 'true'::jsonb or p_payload->>'outcome' not in ('ok','incident') or p_payload->>'outcome' is null then raise exception 'Confirmez la fin du trajet en sécurité';end if;
  if p_payload->>'outcome'='incident' then
   incident_text:=btrim(coalesce(p_payload->>'incident',''));
   if length(incident_text) not between 3 and 4000 or jsonb_typeof(p_payload->'investigation') is distinct from 'boolean' then raise exception 'Précisez l’événement et votre demande de suivi';end if;
   investigation:=(p_payload->>'investigation')::boolean;
  end if;
  update ovr_driver_dispatch.trip_inspections set stage='return_photos',arrived_at=clock_timestamp(),incident=incident_text,investigation_requested=investigation where booking_id=b.id and driver_id=d returning * into i;
 elsif p_action='close' then
  if i.stage='completed' and b.status='completed' then return jsonb_build_object('stage','completed','details',details);end if;
  if i.stage is distinct from 'ready_to_close' or b.status<>'in_progress' or p_payload->'confirmed' is distinct from 'true'::jsonb then raise exception 'Clôture non autorisée';end if;
  update ovr_driver_dispatch.trip_inspections set stage='completed',completed_at=clock_timestamp() where booking_id=b.id and driver_id=d returning * into i;
  update public.customer_bookings set status='completed',updated_at=now() where id=b.id;
  insert into public.customer_booking_status_history(booking_id,actor_user_id,status,reason) values(b.id,d,'completed','Contrôles de fin de mission validés');
 elsif p_action<>'read' then raise exception 'Action inconnue';
 end if;
 if i.stage in ('pickup_photos','return_photos') then
  phase:=case when i.stage='pickup_photos' then 'before' else 'after' end;
  select coalesce(jsonb_object_agg(f.slot,f.name),'{}'::jsonb) into pending from (
   select distinct on (split_part(o.name,'/',4)) split_part(o.name,'/',4) slot,o.name from storage.objects o
   where o.bucket_id='ovr-trip-inspections' and o.name like d::text||'/'||b.id::text||'/'||phase||'/%'
   and o.created_at>=case when phase='before' then i.confirmed_at else i.arrived_at end order by split_part(o.name,'/',4),o.created_at desc,o.name desc
  )f;
 end if;
 return jsonb_build_object('stage',case when i.stage='pickup_photos' and i.confirmed_details is distinct from details then 'confirm' else coalesce(i.stage,case when b.status='accepted' then 'confirm' else 'legacy' end) end,'details',details,'pending_photos',coalesce(pending,'{}'::jsonb),'started_at',i.started_at,'arrived_at',i.arrived_at);
end $$;
revoke all on function public.ovr_driver_trip_inspection(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.ovr_driver_trip_inspection(uuid,text,jsonb) to authenticated;

create function public.ovr_admin_trip_inspections(p_booking_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not coalesce(public.is_ovr_admin(),false) then raise exception 'Accès administrateur requis' using errcode='42501';end if;
 return (select coalesce(jsonb_agg(to_jsonb(i)||jsonb_build_object('driver_name',concat_ws(' ',d.first_name,d.last_name)) order by i.confirmed_at),'[]'::jsonb) from ovr_driver_dispatch.trip_inspections i join public.ovr_driver_profiles d on d.user_id=i.driver_id where i.booking_id=p_booking_id);
end $$;
revoke all on function public.ovr_admin_trip_inspections(uuid) from public,anon,authenticated;
grant execute on function public.ovr_admin_trip_inspections(uuid) to authenticated;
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
       coalesce(i.assignment_source='admin',false) as assigned_by_admin,'myovr'::text as source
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
-- CREATE OR REPLACE retains the current authenticated-only ACL.
CREATE OR REPLACE FUNCTION public.ovr_driver_myovr_mission_history(p_limit integer DEFAULT 50, p_offset integer DEFAULT 0, p_scope text DEFAULT 'all'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_driver uuid:=auth.uid();v_result jsonb;
begin
 if v_driver is null or not coalesce(public.ovr_driver_secret_unlocked(),false)
    or not coalesce(ovr_driver_dispatch.driver_eligible(v_driver),false)
    or not exists(select 1 from public.ovr_driver_profiles p where p.user_id=v_driver and p.archived_at is null)
 then raise exception 'Profil chauffeur actif requis' using errcode='42501';end if;
 if p_limit is null or p_limit not between 1 and 100 or p_offset is null or p_offset not between 0 and 10000
 then raise exception 'Pagination invalide' using errcode='22023';end if;
 if p_scope is null or p_scope not in ('all','upcoming','history') then
  raise exception 'Périmètre invalide' using errcode='22023';end if;
 -- Existing indexed responses are the authority for assignment; a decline or
 -- another chauffeur's assignment is never a mission of the current driver.
 with mine as (
  select b.id as booking_id,b.reservation_number,b.pickup_at,b.duration_seconds,
    b.status as booking_status,r.decided_at as assigned_at,
    -- Only the booking-time first name in historical cards, not live contact.
    -- The current/next mission uses its separate scoped contact RPC.
    case when (b.status in ('completed','cancelled','refused')
               or (b.status in ('pending_validation','under_review') and b.pickup_at<now()))
          and char_length(btrim(coalesce(b.customer_first_name,''))) between 1 and 100
          and b.customer_first_name !~ '[[:cntrl:]]'
         then btrim(b.customer_first_name) else null end as first_name,
    coalesce(r.assignment_source='admin',false) as assigned_by_admin,
    'myovr'::text as source,
    case when b.duration_seconds>0 and b.pickup_at is not null and isfinite(b.pickup_at)
         then b.pickup_at + ceil(b.duration_seconds/60.0)*interval '1 minute'
         else null end as estimated_end_at
  from ovr_driver_dispatch.responses r
  join public.customer_bookings b on b.id=r.booking_id
  where r.driver_id=v_driver and r.decision='accepted'
   and (
    p_scope='all'
    or (p_scope='upcoming' and (b.status='in_progress'
       or (b.status='accepted' or (b.status in ('pending_validation','under_review') and b.pickup_at>=now()))))
    or (p_scope='history' and (b.status in ('completed','cancelled','refused')
       or (b.status in ('pending_validation','under_review') and b.pickup_at<now())))
   )
 ), page as (
  select * from mine
  order by case when p_scope='upcoming' then pickup_at end asc nulls last,
           case when p_scope<>'upcoming' then pickup_at end desc nulls last,
           assigned_at desc nulls last,booking_id
  limit p_limit offset p_offset
 )
 select jsonb_build_object('total',(select count(*) from mine),
   'missions',coalesce((select jsonb_agg(to_jsonb(p) order by
      case when p_scope='upcoming' then p.pickup_at end asc nulls last,
      case when p_scope<>'upcoming' then p.pickup_at end desc nulls last,
      p.assigned_at desc nulls last,p.booking_id) from page p),'[]'::jsonb))
 into v_result;
 return v_result;
end $function$;
notify pgrst,'reload schema';
commit;
