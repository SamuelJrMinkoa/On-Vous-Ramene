BEGIN;
-- Explicitly selected cash requests only, never expose an unpaid online-card draft.
ALTER TABLE public.customer_bookings ADD COLUMN cash_booking_key uuid, ADD COLUMN cash_booking_fixed boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX customer_bookings_customer_request_key_unique
 ON public.customer_bookings(user_id,coalesce(paid_draft_key,cash_booking_key))
 WHERE paid_draft_key IS NOT NULL OR cash_booking_key IS NOT NULL;
ALTER TABLE public.customer_bookings ADD CONSTRAINT customer_bookings_cash_request_guard CHECK (
 cash_booking_fixed = (cash_booking_key IS NOT NULL) AND (cash_booking_key IS NULL OR (paid_draft_key IS NULL AND payment_method IS NOT DISTINCT FROM 'cash_on_site'
 AND status <> 'pending_payment'
 AND payment_status IN ('due_on_site','paid_cash_on_site','partially_paid','failed','cancelled','refunded')))
);
CREATE FUNCTION public.create_my_ovr_cash_booking(p_service_type text, p_origin_label text, p_destination_label text, p_origin_point jsonb, p_destination_point jsonb, p_route_geometry jsonb, p_distance_meters integer, p_duration_seconds integer, p_pickup_at timestamp with time zone, p_vehicle_id uuid, p_allow_foldable_transport boolean, p_additional_info text, p_terms_accepted boolean, p_terms_version text, p_privacy_accepted boolean, p_privacy_version text, p_idempotency_key uuid, p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE uid uuid:=p_user; b public.customer_bookings; profile_data public.profiles; vehicle_data jsonb; preference_data jsonb; price integer; history_id uuid; clean_info text:=left(btrim(coalesce(p_additional_info,'')),2000); 
BEGIN
 IF uid IS NULL OR auth.role() IS DISTINCT FROM 'service_role' OR NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=uid AND role='customer') THEN RAISE EXCEPTION 'Compte myOVR requis.' USING ERRCODE='42501'; END IF;
 SELECT * INTO profile_data FROM public.profiles WHERE id=uid AND account_status='active';
 IF NOT FOUND THEN RAISE EXCEPTION 'Profil myOVR actif requis.' USING ERRCODE='42501'; END IF;
 IF p_idempotency_key IS NULL OR p_service_type IS DISTINCT FROM 'personal_return' OR p_vehicle_id IS NULL THEN RAISE EXCEPTION 'Cette demande n’est pas éligible au paiement en espèces.' USING ERRCODE='22023'; END IF;
 IF p_terms_accepted IS DISTINCT FROM true OR p_privacy_accepted IS DISTINCT FROM true OR p_terms_version IS DISTINCT FROM 'cgv-ovr-experimentation-2026-11-v1' OR p_privacy_version IS DISTINCT FROM 'privacy-ovr-2026-12-v1' THEN RAISE EXCEPTION 'Les conditions et la politique de confidentialité doivent être acceptées.' USING ERRCODE='22023'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('myovr-paid-draft:'||uid::text||':'||p_idempotency_key::text,0));
 SELECT * INTO b FROM public.customer_bookings WHERE user_id=uid AND (cash_booking_key=p_idempotency_key OR paid_draft_key=p_idempotency_key);
 IF FOUND AND b.cash_booking_key IS DISTINCT FROM p_idempotency_key THEN RAISE EXCEPTION 'Une demande par carte existe déjà pour ce récapitulatif.' USING ERRCODE='22023'; END IF;
 IF FOUND THEN
  IF b.origin_label IS DISTINCT FROM btrim(p_origin_label) OR b.destination_label IS DISTINCT FROM btrim(p_destination_label) OR b.origin_point IS DISTINCT FROM p_origin_point OR b.destination_point IS DISTINCT FROM p_destination_point OR b.pickup_at IS DISTINCT FROM p_pickup_at OR b.vehicle_id IS DISTINCT FROM p_vehicle_id OR b.additional_info IS DISTINCT FROM clean_info OR b.distance_meters IS DISTINCT FROM p_distance_meters OR b.duration_seconds IS DISTINCT FROM p_duration_seconds OR b.allow_foldable_transport IS DISTINCT FROM coalesce(p_allow_foldable_transport,false) OR b.route_geometry IS DISTINCT FROM p_route_geometry THEN RAISE EXCEPTION 'Le trajet a changé. Recommencez depuis le récapitulatif.' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object('id',b.id,'reservation_number',b.reservation_number,'status',b.status,'payment_status',b.payment_status);
 END IF;
 IF length(btrim(coalesce(p_origin_label,''))) NOT BETWEEN 4 AND 300 OR length(btrim(coalesce(p_destination_label,''))) NOT BETWEEN 4 AND 300 OR jsonb_typeof(p_origin_point) IS DISTINCT FROM 'object' OR jsonb_typeof(p_destination_point) IS DISTINCT FROM 'object' OR jsonb_typeof(p_route_geometry) IS DISTINCT FROM 'object' OR octet_length(p_route_geometry::text)>1000000 OR p_distance_meters IS NULL OR p_distance_meters NOT BETWEEN 1 AND 300000 OR p_duration_seconds IS NULL OR p_duration_seconds NOT BETWEEN 1 AND 2999 OR p_pickup_at IS NULL OR NOT isfinite(p_pickup_at) OR p_pickup_at<now()+interval '2 hours' THEN RAISE EXCEPTION 'Trajet ou horaire non éligible.' USING ERRCODE='22023'; END IF;
 SELECT jsonb_build_object('label',label,'make',make,'model',model,'year',year,'color',color,'transmission',transmission) INTO vehicle_data FROM public.customer_vehicles WHERE id=p_vehicle_id AND user_id=uid;
 IF NOT FOUND THEN RAISE EXCEPTION 'Ce véhicule n’appartient pas à ce compte.' USING ERRCODE='42501'; END IF;
 SELECT onboarding_answers INTO preference_data FROM public.customer_preferences WHERE user_id=uid;
 price:=public.ovr_route_price_for_duration(p_duration_seconds);
 IF price IS NULL OR price NOT BETWEEN 50 AND 999999 THEN RAISE EXCEPTION 'Montant non disponible.' USING ERRCODE='22023'; END IF;
 INSERT INTO public.customer_bookings(user_id,vehicle_id,service_type,status,origin_label,destination_label,origin_point,destination_point,route_geometry,distance_meters,duration_seconds,estimated_price_cents,pickup_at,allow_foldable_transport,vehicle_snapshot,customer_first_name,customer_last_name,customer_email,customer_phone,preferred_valet,additional_info,terms_accepted_at,terms_version,privacy_accepted_at,privacy_version,payment_method,payment_status,cash_booking_key,cash_booking_fixed)
 VALUES(uid,p_vehicle_id,'personal_return','pending_validation',btrim(p_origin_label),btrim(p_destination_label),p_origin_point,p_destination_point,p_route_geometry,p_distance_meters,p_duration_seconds,price,p_pickup_at,coalesce(p_allow_foldable_transport,false),vehicle_data,coalesce(profile_data.first_name,''),coalesce(profile_data.last_name,''),coalesce(profile_data.email,''),coalesce(profile_data.phone,''),coalesce(preference_data->>'valet_gender','no_preference'),clean_info,now(),p_terms_version,now(),p_privacy_version,'cash_on_site','due_on_site',p_idempotency_key,true) RETURNING * INTO b;
 INSERT INTO public.customer_booking_status_history(booking_id,actor_user_id,status) VALUES(b.id,b.user_id,'pending_validation') RETURNING id INTO history_id;
 INSERT INTO public.customer_booking_email_outbox(booking_id,event_id,event_type) VALUES(b.id,history_id,'booking_created');
 INSERT INTO public.admin_notifications(notification_type,user_id,account_type,payload) VALUES('customer_booking',b.user_id,'customer',jsonb_build_object('booking_id',b.id,'reservation_number',b.reservation_number,'pickup_at',b.pickup_at,'origin',b.origin_label,'destination',b.destination_label,'payment_method','cash_on_site','payment_status','due_on_site','amount_cents',price));
 RETURN jsonb_build_object('id',b.id,'reservation_number',b.reservation_number,'status',b.status,'payment_status',b.payment_status);
END $function$
;
REVOKE ALL ON FUNCTION public.create_my_ovr_cash_booking(text,text,text,jsonb,jsonb,jsonb,integer,integer,timestamptz,uuid,boolean,text,boolean,text,boolean,text,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.create_my_ovr_cash_booking(text,text,text,jsonb,jsonb,jsonb,integer,integer,timestamptz,uuid,boolean,text,boolean,text,boolean,text,uuid,uuid) TO service_role;
-- Preserve legacy checkout behavior, but never convert a newly submitted cash booking into visible unpaid card_online.
CREATE OR REPLACE FUNCTION public.myovr_stripe_checkout_begin(p_booking uuid, p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE b public.customer_bookings; a public.myovr_stripe_checkout_attempts; draft boolean;
BEGIN
 IF p_user IS NULL OR NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=p_user AND role='customer') OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_user AND account_status='active') THEN RETURN NULL; END IF;
 SELECT * INTO b FROM public.customer_bookings WHERE id=p_booking AND user_id=p_user FOR UPDATE;
 IF NOT FOUND OR b.cash_booking_key IS NOT NULL OR b.status NOT IN ('pending_payment','pending_validation','under_review') OR b.service_type<>'personal_return' OR b.pickup_at<=now()+interval '45 minutes' THEN RETURN NULL; END IF;
 draft:=b.status='pending_payment';
 IF draft AND (b.paid_draft_key IS NULL OR b.payment_method IS DISTINCT FROM 'card_online') THEN RETURN NULL; END IF;
 SELECT * INTO a FROM public.myovr_stripe_checkout_attempts WHERE booking_id=b.id AND state<>'expired' FOR UPDATE;
 IF FOUND THEN
  IF a.state<>'open' THEN RETURN NULL; END IF;
  IF a.session_id IS NOT NULL OR a.created_at>now()-interval '2 minutes' THEN RETURN public.myovr_stripe_checkout_webhook_lookup(a.id); END IF;
  UPDATE public.myovr_stripe_checkout_attempts SET state='expired' WHERE id=a.id;
  b.payment_method:=a.previous_method;
  b.payment_status:=CASE WHEN draft THEN 'pending_online' ELSE 'due_on_site' END;
 END IF;
 IF b.amount_paid_cents<>0 OR b.estimated_price_cents IS NULL OR b.estimated_price_cents NOT BETWEEN 50 AND 999999 THEN RETURN NULL; END IF;
 IF draft THEN
  IF b.payment_status<>'pending_online' OR b.payment_method IS DISTINCT FROM 'card_online' THEN RETURN NULL; END IF;
 ELSE
  IF b.payment_status<>'due_on_site' OR b.payment_method IS NULL OR b.payment_method NOT IN ('card_on_site','cash_on_site') THEN RETURN NULL; END IF;
 END IF;
 INSERT INTO public.myovr_stripe_checkout_attempts(booking_id,amount_cents,previous_method) VALUES(b.id,b.estimated_price_cents,b.payment_method) RETURNING * INTO a;
 UPDATE public.customer_bookings SET payment_method='card_online',payment_status='checkout_open',updated_at=now() WHERE id=b.id;
 RETURN public.myovr_stripe_checkout_webhook_lookup(a.id);
END $function$
;
-- Dispatch eligibility is not financial settlement: retain auto_paid_booking unchanged.
CREATE FUNCTION ovr_driver_dispatch.dispatchable_booking(p_booking_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path=''
AS $$
 SELECT ovr_driver_dispatch.auto_paid_booking(p_booking_id) OR EXISTS (
 SELECT 1 FROM public.customer_bookings b
 WHERE b.id=p_booking_id AND b.cash_booking_fixed IS TRUE
   AND b.cash_booking_key IS NOT NULL AND b.paid_draft_key IS NULL
   AND b.payment_method='cash_on_site' AND b.payment_status='due_on_site'
   AND b.estimated_price_cents>0 AND b.amount_paid_cents=0
   AND b.payment_received_at IS NULL
 );
$$;
REVOKE ALL ON FUNCTION ovr_driver_dispatch.dispatchable_booking(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION ovr_driver_dispatch.capture_mission_alert(p_outbox_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_booking uuid;v_event uuid;v_count integer;v_min timestamptz;
begin
 select installed_at into v_min from ovr_driver_dispatch.mission_alert_control where singleton;
 select b.id,h.id into v_booking,v_event
 from public.customer_booking_email_outbox n
 join public.customer_bookings b on b.id=n.booking_id
 join public.customer_booking_status_history h on h.id=n.event_id and h.booking_id=b.id
 where n.id=p_outbox_id and n.event_type='booking_created' and h.status='pending_validation'
  and h.actor_user_id=b.user_id and h.created_at>=v_min and n.created_at>=v_min
  and (case when b.cash_booking_fixed then b.created_at else b.payment_received_at end)>=v_min
  and (case when b.cash_booking_fixed then b.created_at else b.payment_received_at end)>now()-interval '23 hours'
  and b.status in ('pending_validation','under_review') and b.pickup_at>now()
  and ovr_driver_dispatch.dispatchable_booking(b.id)
  and not exists(select 1 from ovr_driver_dispatch.responses r where r.booking_id=b.id and r.decision='accepted');
 if v_booking is null then return 0;end if;
 insert into ovr_driver_dispatch.mission_alert_events(booking_id,event_id) values(v_booking,v_event)
 on conflict(booking_id) do nothing;
 if not found then return 0;end if;
 insert into ovr_driver_dispatch.mission_alert_outbox(booking_id,driver_id)
 select v_booking,p.user_id from public.ovr_driver_profiles p
 where p.state='active' and p.photo_status='approved' and p.archived_at is null
  and ovr_driver_dispatch.mission_alert_payload(v_booking,p.user_id) is not null
 on conflict(booking_id,driver_id) do nothing;
 get diagnostics v_count=row_count;
 return v_count;
end $function$
;

CREATE OR REPLACE FUNCTION ovr_driver_dispatch.mission_alert_payload(p_booking_id uuid, p_driver_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object('recipient',lower(btrim(u.email)),'pickup_at',b.pickup_at)
 from public.customer_bookings b
 join auth.users u on u.id=p_driver_id
 left join ovr_driver_dispatch.mission_alert_preferences p on p.driver_id=p_driver_id
 where b.id=p_booking_id and b.status in ('pending_validation','under_review')
  and b.pickup_at>now() and b.user_id<>p_driver_id and coalesce(p.enabled,true)
  and length(btrim(coalesce(u.email,''))) between 3 and 254
  and btrim(u.email) ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  and ovr_driver_dispatch.driver_eligible(p_driver_id)
  and coalesce(private.ovr_driver_new_assignments_allowed(p_driver_id),false)
  and private.ovr_driver_online_for_new_missions(p_driver_id)
  and exists(select 1 from public.ovr_driver_profiles d where d.user_id=p_driver_id and d.archived_at is null)
  and ovr_driver_dispatch.dispatchable_booking(b.id)
  and not exists(select 1 from ovr_driver_dispatch.responses r
    where r.booking_id=b.id and (r.decision='accepted' or (r.driver_id=p_driver_id and r.decision='rejected')))
 limit 1;
$function$
;

CREATE OR REPLACE FUNCTION ovr_driver_dispatch.sweep_mission_alerts()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid;v_count integer:=0;
begin
 for v_id in
  select n.id from public.customer_booking_email_outbox n
  join public.customer_bookings b on b.id=n.booking_id
  join public.customer_booking_status_history h on h.id=n.event_id and h.booking_id=b.id
  cross join ovr_driver_dispatch.mission_alert_control c
  where n.event_type='booking_created' and h.status='pending_validation' and h.actor_user_id=b.user_id
   and h.created_at>=c.installed_at and n.created_at>=c.installed_at and (case when b.cash_booking_fixed then b.created_at else b.payment_received_at end)>=c.installed_at
   and (case when b.cash_booking_fixed then b.created_at else b.payment_received_at end)>now()-interval '23 hours' and b.pickup_at>now()
   and b.status in ('pending_validation','under_review') and ovr_driver_dispatch.dispatchable_booking(b.id)
   and not exists(select 1 from ovr_driver_dispatch.responses r where r.booking_id=b.id and r.decision='accepted')
   and not exists(select 1 from ovr_driver_dispatch.mission_alert_events e where e.booking_id=b.id)
  order by n.created_at,n.id limit 50
 loop
  begin v_count:=v_count+ovr_driver_dispatch.capture_mission_alert(v_id);
   exception when others then raise warning 'OVR mission alert capture retry deferred (%)',SQLSTATE;
  end;
 end loop;
 begin perform ovr_driver_dispatch.launch_mission_alert_worker();
 exception when others then raise warning 'OVR mission alert wake retry deferred (%)',SQLSTATE;end;
 return v_count;
end $function$
;

CREATE OR REPLACE FUNCTION private.ovr_admin_attention_from_notification(p_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare n public.admin_notifications%rowtype;v_booking uuid;v_kind text;
begin
 select * into n from public.admin_notifications where id=p_id;
 if not found or n.user_id is null then return false;end if;
 if n.notification_type='account_registration' and n.account_type in ('customer','professional') then
  v_kind:=case when n.account_type='customer' then 'myovr_signup' else 'club_signup' end;
  if not exists(select 1 from auth.users u where u.id=n.user_id) then return false;end if;
  insert into private.ovr_admin_attention_events(kind,account_user_id,created_at)
  values(v_kind,n.user_id,n.created_at) on conflict do nothing;
  return found;
 elsif n.notification_type='customer_booking' and n.account_type='customer'
    and coalesce(n.payload->>'booking_id','') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
  v_booking:=(n.payload->>'booking_id')::uuid;
  -- Authoritative dispatch-eligible booking and matching customer, never an unpaid
  -- online draft or arbitrary field of a notification payload.
  if not exists(select 1 from public.customer_bookings b where b.id=v_booking and b.user_id=n.user_id
    and b.status<>'pending_payment' and ovr_driver_dispatch.dispatchable_booking(b.id)) then return false;end if;
  insert into private.ovr_admin_attention_events(kind,booking_id,created_at)
  values('myovr_booking',v_booking,n.created_at) on conflict do nothing;
  return found;
 end if;
 return false;
end $function$
;

CREATE OR REPLACE FUNCTION private.ovr_admin_attention_reconcile()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid;v_count integer:=0;activation timestamptz;
begin
 select installed_at into activation from private.ovr_admin_attention_config where singleton;
 for v_id in
  select n.id from public.admin_notifications n
  where n.created_at>=activation and n.user_id is not null
   and (
    (n.notification_type='account_registration' and n.account_type in ('customer','professional')
     and exists(select 1 from auth.users u where u.id=n.user_id)
     and not exists(select 1 from private.ovr_admin_attention_events e where e.account_user_id=n.user_id
       and e.kind=case when n.account_type='customer' then 'myovr_signup' else 'club_signup' end))
    or (n.notification_type='customer_booking' and n.account_type='customer'
     and exists(select 1 from public.customer_bookings b where b.id=case when coalesce(n.payload->>'booking_id','') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then (n.payload->>'booking_id')::uuid else null end
       and b.user_id=n.user_id and b.status<>'pending_payment' and ovr_driver_dispatch.dispatchable_booking(b.id)
       and not exists(select 1 from private.ovr_admin_attention_events e where e.booking_id=b.id)))
   )
  order by n.created_at,n.id limit 100
 loop
  begin if private.ovr_admin_attention_from_notification(v_id) then v_count:=v_count+1;end if;
  exception when others then raise warning 'OVR attention reconcile deferred (%)',SQLSTATE;end;
 end loop;
 insert into private.ovr_admin_attention_events(kind,club_request_id,created_at)
 select 'club_request',e.id,coalesce(e.company_finalized_at,e.created_at)
 from public.event_requests e
 where e.status in ('submitted','under_review')
  and coalesce(e.company_finalized_at,e.created_at)>=activation
  and not exists(select 1 from private.ovr_admin_attention_events a where a.club_request_id=e.id)
 order by coalesce(e.company_finalized_at,e.created_at),e.id limit 100
 on conflict do nothing;
 if found or v_count>0 then perform private.ovr_admin_attention_wake();end if;
end $function$
;

CREATE OR REPLACE FUNCTION public.ovr_admin_attention_alerts(p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=auth.uid();result jsonb;
begin
 if actor is null or not coalesce(public.is_ovr_admin(),false) then
  raise exception 'Accès administrateur vérifié requis' using errcode='42501';end if;
 if p_limit is null or p_limit not between 1 and 100 then raise exception 'Limite invalide' using errcode='22023';end if;
 -- Best-effort recovery before reading. Browsers cannot directly insert events.
 begin perform private.ovr_admin_attention_reconcile();
 exception when others then raise warning 'OVR attention reconciliation deferred (%)',SQLSTATE;end;
 with unseen as (
  select a.id,a.kind,coalesce(a.booking_id,a.club_request_id) as entity_id,a.created_at,
   case when a.kind='myovr_booking' then b.status when a.kind='club_request' then e.status else null end as status,
   case when a.kind='myovr_booking' then b.reservation_number else null end as reference
  from private.ovr_admin_attention_events a
  left join public.customer_bookings b on b.id=a.booking_id
  left join public.event_requests e on e.id=a.club_request_id
  where not exists(select 1 from private.ovr_admin_attention_ack m where m.admin_id=actor and m.alert_id=a.id)
   and (not a.bootstrap or
     (a.kind='myovr_booking' and b.status in ('pending_validation','under_review') and b.pickup_at>now() and ovr_driver_dispatch.dispatchable_booking(b.id))
     or (a.kind='club_request' and e.status in ('submitted','under_review') and ovrclub_invite_private.event_deadline(e.event_date,e.start_time,e.end_time)>now()))
 ), page as (
  select * from unseen order by created_at desc,id limit p_limit
 )
 select jsonb_build_object('total',(select count(*) from unseen),
  'counts',jsonb_build_object('myovr_booking',(select count(*) from unseen where kind='myovr_booking'),
   'club_request',(select count(*) from unseen where kind='club_request'),
   'myovr_signup',(select count(*) from unseen where kind='myovr_signup'),
   'club_signup',(select count(*) from unseen where kind='club_signup')),
  'alerts',coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at desc,p.id) from page p),'[]'::jsonb))
 into result;
 return result;
end $function$
;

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
       case when b.cash_booking_fixed then b.payment_method else null end as payment_method,
       case when b.cash_booking_fixed then b.payment_status else null end as payment_status,
       case when b.cash_booking_fixed then b.estimated_price_cents else null end as estimated_price_cents,
       case when b.cash_booking_fixed then b.amount_paid_cents else null end as amount_paid_cents,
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
         and ovr_driver_dispatch.dispatchable_booking(b.id)
         and not ovr_driver_dispatch.driver_schedule_conflict(v_driver,b.id,b.pickup_at,b.duration_seconds)
       ))
     order by b.pickup_at,b.id limit 100
   ) d
 );
end $function$
;

CREATE OR REPLACE FUNCTION public.ovr_driver_respond_myovr_request(p_booking_id uuid, p_decision text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_driver uuid:=auth.uid(); b public.customer_bookings%rowtype; v_winner uuid; v_previous text; v_history uuid;
begin
 if p_decision is null or p_decision not in ('accept','reject') then
  raise exception 'Choix de réponse invalide' using errcode='22023';end if;
 if v_driver is null or not coalesce(public.ovr_driver_secret_unlocked(),false)
    or not ovr_driver_dispatch.driver_eligible(v_driver) then
  raise exception 'Profil chauffeur actif requis' using errcode='42501';end if;
 -- Same lock order as manual assignment and Stripe settlement: booking first.
 select * into b from public.customer_bookings where id=p_booking_id for update;
 if not found or b.status not in ('pending_validation','under_review','accepted') or b.pickup_at is null
    or b.pickup_at<=clock_timestamp() then return jsonb_build_object('state','unavailable');end if;
 -- Serialize assignments to this chauffeur, even for two different bookings.
 perform 1 from public.ovr_driver_profiles where user_id=v_driver and state='active' and photo_status='approved' and archived_at is null for update;
 if not found or not ovr_driver_dispatch.driver_eligible(v_driver)
    or not coalesce(public.ovr_driver_secret_unlocked(),false) then
  raise exception 'Profil chauffeur actif requis' using errcode='42501';end if;
 select driver_id into v_winner from ovr_driver_dispatch.responses where booking_id=b.id and decision='accepted';
 if v_winner is not null then
  -- A replay can read the original result, but cannot confirm a preexisting
  -- manually-assigned booking, or queue another status/email event.
  return case when v_winner=v_driver and p_decision='accept' then jsonb_build_object('state','accepted','booking_status',b.status)
   else jsonb_build_object('state','unavailable') end;
 end if;
 if b.status not in ('pending_validation','under_review') or b.user_id=v_driver
    or not ovr_driver_dispatch.dispatchable_booking(b.id)
    or not ovr_driver_dispatch.dispatch_ready_driver(v_driver) then
  return jsonb_build_object('state','unavailable');end if;
 select decision into v_previous from ovr_driver_dispatch.responses where booking_id=b.id and driver_id=v_driver;
 if v_previous='rejected' then
  return jsonb_build_object('state',case when p_decision='reject' then 'rejected' else 'unavailable' end);
 end if;
 if p_decision='reject' then
  insert into ovr_driver_dispatch.responses(booking_id,driver_id,decision) values(b.id,v_driver,'rejected');
  return jsonb_build_object('state','rejected');
 end if;
 if ovr_driver_dispatch.driver_schedule_conflict(v_driver,b.id,b.pickup_at,b.duration_seconds) then
  return jsonb_build_object('state','unavailable');end if;
 -- Assignment, acceptance guard, status history and existing confirmation outbox
 -- run in ONE transaction. Any failure rolls all four back; the existing unique
 -- index prevents two accepted drivers. The existing outbox trigger queues email
 -- after commit; repeated acceptance never creates another history/outbox event.
 insert into ovr_driver_dispatch.responses(booking_id,driver_id,decision,assignment_source)
 values(b.id,v_driver,'accepted','driver');
 update public.customer_bookings set status='accepted',decline_reason='',updated_at=now() where id=b.id;
 insert into public.customer_booking_status_history(booking_id,actor_user_id,status,reason)
 values(b.id,v_driver,'accepted','Confirmation automatique par le chauffeur') returning id into v_history;
 insert into public.customer_booking_email_outbox(booking_id,event_id,event_type)
 values(b.id,v_history,'status_changed');
 return jsonb_build_object('state','accepted','booking_status','accepted');
end $function$
;
COMMIT;
