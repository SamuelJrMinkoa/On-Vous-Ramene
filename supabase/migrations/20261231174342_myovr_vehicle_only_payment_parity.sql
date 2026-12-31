CREATE OR REPLACE FUNCTION public.create_my_ovr_cash_booking(p_service_type text, p_origin_label text, p_destination_label text, p_origin_point jsonb, p_destination_point jsonb, p_route_geometry jsonb, p_distance_meters integer, p_duration_seconds integer, p_pickup_at timestamp with time zone, p_vehicle_id uuid, p_allow_foldable_transport boolean, p_additional_info text, p_terms_accepted boolean, p_terms_version text, p_privacy_accepted boolean, p_privacy_version text, p_idempotency_key uuid, p_user uuid)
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
 IF p_idempotency_key IS NULL OR (p_service_type IS NULL OR p_service_type NOT IN ('personal_return','vehicle_only')) OR p_vehicle_id IS NULL THEN RAISE EXCEPTION 'Cette demande n’est pas éligible au paiement en espèces.' USING ERRCODE='22023'; END IF;
 IF p_service_type='vehicle_only' AND (NOT starts_with(split_part(clean_info,E'\n',1),'Adresse de récupération des clés : ') OR coalesce(char_length(nullif(btrim(substr(split_part(clean_info, E'\n', 1),char_length('Adresse de récupération des clés : ')+1)),'')),0) NOT BETWEEN 4 AND 250 OR NOT starts_with(split_part(clean_info,E'\n',2),'Personne qui remettra les clés : ') OR coalesce(char_length(nullif(btrim(substr(split_part(clean_info, E'\n', 2),char_length('Personne qui remettra les clés : ')+1)),'')),0) NOT BETWEEN 2 AND 100 OR NOT starts_with(split_part(clean_info,E'\n',3),'Téléphone de remise des clés : ') OR coalesce(nullif(btrim(substr(split_part(clean_info, E'\n', 3),char_length('Téléphone de remise des clés : ')+1)),''),'') !~ '^[+0-9(). -]+$' OR char_length(regexp_replace(coalesce(nullif(btrim(substr(split_part(clean_info, E'\n', 3),char_length('Téléphone de remise des clés : ')+1)),''),''),'[^0-9]','','g')) NOT BETWEEN 8 AND 15) THEN RAISE EXCEPTION 'Indiquez l’adresse, le nom et le téléphone de la personne qui remettra les clés.' USING ERRCODE='22023'; END IF;
 IF p_terms_accepted IS DISTINCT FROM true OR p_privacy_accepted IS DISTINCT FROM true OR p_terms_version IS DISTINCT FROM 'cgv-ovr-experimentation-2026-11-v1' OR p_privacy_version IS DISTINCT FROM 'privacy-ovr-2026-12-v1' THEN RAISE EXCEPTION 'Les conditions et la politique de confidentialité doivent être acceptées.' USING ERRCODE='22023'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('myovr-paid-draft:'||uid::text||':'||p_idempotency_key::text,0));
 SELECT * INTO b FROM public.customer_bookings WHERE user_id=uid AND (cash_booking_key=p_idempotency_key OR paid_draft_key=p_idempotency_key);
 IF FOUND AND b.cash_booking_key IS DISTINCT FROM p_idempotency_key THEN RAISE EXCEPTION 'Une demande par carte existe déjà pour ce récapitulatif.' USING ERRCODE='22023'; END IF;
 IF FOUND THEN
  IF b.service_type IS DISTINCT FROM p_service_type OR b.origin_label IS DISTINCT FROM btrim(p_origin_label) OR b.destination_label IS DISTINCT FROM btrim(p_destination_label) OR b.origin_point IS DISTINCT FROM p_origin_point OR b.destination_point IS DISTINCT FROM p_destination_point OR b.pickup_at IS DISTINCT FROM p_pickup_at OR b.vehicle_id IS DISTINCT FROM p_vehicle_id OR b.additional_info IS DISTINCT FROM clean_info OR b.distance_meters IS DISTINCT FROM p_distance_meters OR b.duration_seconds IS DISTINCT FROM p_duration_seconds OR b.allow_foldable_transport IS DISTINCT FROM coalesce(p_allow_foldable_transport,false) OR b.route_geometry IS DISTINCT FROM p_route_geometry THEN RAISE EXCEPTION 'Le trajet a changé. Recommencez depuis le récapitulatif.' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object('id',b.id,'reservation_number',b.reservation_number,'status',b.status,'payment_status',b.payment_status);
 END IF;
 IF length(btrim(coalesce(p_origin_label,''))) NOT BETWEEN 4 AND 300 OR length(btrim(coalesce(p_destination_label,''))) NOT BETWEEN 4 AND 300 OR jsonb_typeof(p_origin_point) IS DISTINCT FROM 'object' OR jsonb_typeof(p_destination_point) IS DISTINCT FROM 'object' OR jsonb_typeof(p_route_geometry) IS DISTINCT FROM 'object' OR octet_length(p_route_geometry::text)>1000000 OR p_distance_meters IS NULL OR p_distance_meters NOT BETWEEN 1 AND 300000 OR p_duration_seconds IS NULL OR p_duration_seconds NOT BETWEEN 1 AND 2999 OR p_pickup_at IS NULL OR NOT isfinite(p_pickup_at) OR p_pickup_at<now() + (CASE WHEN now() < timestamptz '2027-01-02 00:00:00+01' THEN interval '1 hour' ELSE interval '2 hours' END) THEN RAISE EXCEPTION 'Trajet ou horaire non éligible.' USING ERRCODE='22023'; END IF;
 SELECT jsonb_build_object('label',label,'make',make,'model',model,'year',year,'color',color,'transmission',transmission) INTO vehicle_data FROM public.customer_vehicles WHERE id=p_vehicle_id AND user_id=uid;
 IF NOT FOUND THEN RAISE EXCEPTION 'Ce véhicule n’appartient pas à ce compte.' USING ERRCODE='42501'; END IF;
 SELECT onboarding_answers INTO preference_data FROM public.customer_preferences WHERE user_id=uid;
 price:=public.ovr_route_price_for_duration(p_duration_seconds);
 IF price IS NULL OR price NOT BETWEEN 50 AND 999999 THEN RAISE EXCEPTION 'Montant non disponible.' USING ERRCODE='22023'; END IF;
 INSERT INTO public.customer_bookings(user_id,vehicle_id,service_type,status,origin_label,destination_label,origin_point,destination_point,route_geometry,distance_meters,duration_seconds,estimated_price_cents,pickup_at,allow_foldable_transport,vehicle_snapshot,customer_first_name,customer_last_name,customer_email,customer_phone,preferred_valet,additional_info,terms_accepted_at,terms_version,privacy_accepted_at,privacy_version,payment_method,payment_status,cash_booking_key,cash_booking_fixed)
 VALUES(uid,p_vehicle_id,p_service_type,'pending_validation',btrim(p_origin_label),btrim(p_destination_label),p_origin_point,p_destination_point,p_route_geometry,p_distance_meters,p_duration_seconds,price,p_pickup_at,coalesce(p_allow_foldable_transport,false),vehicle_data,coalesce(profile_data.first_name,''),coalesce(profile_data.last_name,''),coalesce(profile_data.email,''),coalesce(profile_data.phone,''),coalesce(preference_data->>'valet_gender','no_preference'),clean_info,now(),p_terms_version,now(),p_privacy_version,'cash_on_site','due_on_site',p_idempotency_key,true) RETURNING * INTO b;
 INSERT INTO public.customer_booking_status_history(booking_id,actor_user_id,status) VALUES(b.id,b.user_id,'pending_validation') RETURNING id INTO history_id;
 INSERT INTO public.customer_booking_email_outbox(booking_id,event_id,event_type) VALUES(b.id,history_id,'booking_created');
 INSERT INTO public.admin_notifications(notification_type,user_id,account_type,payload) VALUES('customer_booking',b.user_id,'customer',jsonb_build_object('booking_id',b.id,'reservation_number',b.reservation_number,'pickup_at',b.pickup_at,'origin',b.origin_label,'destination',b.destination_label,'payment_method','cash_on_site','payment_status','due_on_site','amount_cents',price));
 RETURN jsonb_build_object('id',b.id,'reservation_number',b.reservation_number,'status',b.status,'payment_status',b.payment_status);
END $function$;

CREATE OR REPLACE FUNCTION public.create_my_ovr_paid_booking_draft(p_service_type text, p_origin_label text, p_destination_label text, p_origin_point jsonb, p_destination_point jsonb, p_route_geometry jsonb, p_distance_meters integer, p_duration_seconds integer, p_pickup_at timestamp with time zone, p_vehicle_id uuid, p_allow_foldable_transport boolean, p_additional_info text, p_terms_accepted boolean, p_terms_version text, p_privacy_accepted boolean, p_privacy_version text, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE uid uuid:=auth.uid(); b public.customer_bookings; profile_data public.profiles; vehicle_data jsonb; preference_data jsonb; price integer; clean_info text:=left(btrim(coalesce(p_additional_info,'')),2000); 
BEGIN
 IF uid IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' OR NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=uid AND role='customer') THEN RAISE EXCEPTION 'Compte myOVR requis.' USING ERRCODE='42501'; END IF;
 SELECT * INTO profile_data FROM public.profiles WHERE id=uid AND account_status='active';
 IF NOT FOUND THEN RAISE EXCEPTION 'Profil myOVR actif requis.' USING ERRCODE='42501'; END IF;
 IF p_idempotency_key IS NULL OR (p_service_type IS NULL OR p_service_type NOT IN ('personal_return','vehicle_only')) OR p_vehicle_id IS NULL THEN RAISE EXCEPTION 'Cette demande n’est pas éligible au paiement en ligne.' USING ERRCODE='22023'; END IF;
 IF p_service_type='vehicle_only' AND (NOT starts_with(split_part(clean_info,E'\n',1),'Adresse de récupération des clés : ') OR coalesce(char_length(nullif(btrim(substr(split_part(clean_info, E'\n', 1),char_length('Adresse de récupération des clés : ')+1)),'')),0) NOT BETWEEN 4 AND 250 OR NOT starts_with(split_part(clean_info,E'\n',2),'Personne qui remettra les clés : ') OR coalesce(char_length(nullif(btrim(substr(split_part(clean_info, E'\n', 2),char_length('Personne qui remettra les clés : ')+1)),'')),0) NOT BETWEEN 2 AND 100 OR NOT starts_with(split_part(clean_info,E'\n',3),'Téléphone de remise des clés : ') OR coalesce(nullif(btrim(substr(split_part(clean_info, E'\n', 3),char_length('Téléphone de remise des clés : ')+1)),''),'') !~ '^[+0-9(). -]+$' OR char_length(regexp_replace(coalesce(nullif(btrim(substr(split_part(clean_info, E'\n', 3),char_length('Téléphone de remise des clés : ')+1)),''),''),'[^0-9]','','g')) NOT BETWEEN 8 AND 15) THEN RAISE EXCEPTION 'Indiquez l’adresse, le nom et le téléphone de la personne qui remettra les clés.' USING ERRCODE='22023'; END IF;
 IF p_terms_accepted IS DISTINCT FROM true OR p_privacy_accepted IS DISTINCT FROM true OR p_terms_version IS DISTINCT FROM 'cgv-ovr-experimentation-2026-11-v1' OR p_privacy_version IS DISTINCT FROM 'privacy-ovr-2026-12-v1' THEN RAISE EXCEPTION 'Les conditions et la politique de confidentialité doivent être acceptées.' USING ERRCODE='22023'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('myovr-paid-draft:'||uid::text||':'||p_idempotency_key::text,0));
 SELECT * INTO b FROM public.customer_bookings WHERE user_id=uid AND paid_draft_key=p_idempotency_key;
 IF FOUND THEN
  IF b.service_type IS DISTINCT FROM p_service_type OR b.origin_label IS DISTINCT FROM btrim(p_origin_label) OR b.destination_label IS DISTINCT FROM btrim(p_destination_label) OR b.origin_point IS DISTINCT FROM p_origin_point OR b.destination_point IS DISTINCT FROM p_destination_point OR b.pickup_at IS DISTINCT FROM p_pickup_at OR b.vehicle_id IS DISTINCT FROM p_vehicle_id OR b.additional_info IS DISTINCT FROM clean_info OR b.distance_meters IS DISTINCT FROM p_distance_meters OR b.duration_seconds IS DISTINCT FROM p_duration_seconds OR b.allow_foldable_transport IS DISTINCT FROM coalesce(p_allow_foldable_transport,false) OR b.route_geometry IS DISTINCT FROM p_route_geometry THEN RAISE EXCEPTION 'Le trajet a changé. Recommencez depuis le récapitulatif.' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object('id',b.id,'status',b.status,'payment_status',b.payment_status);
 END IF;
 IF length(btrim(coalesce(p_origin_label,''))) NOT BETWEEN 4 AND 300 OR length(btrim(coalesce(p_destination_label,''))) NOT BETWEEN 4 AND 300 OR jsonb_typeof(p_origin_point) IS DISTINCT FROM 'object' OR jsonb_typeof(p_destination_point) IS DISTINCT FROM 'object' OR jsonb_typeof(p_route_geometry) IS DISTINCT FROM 'object' OR octet_length(p_route_geometry::text)>1000000 OR p_distance_meters IS NULL OR p_distance_meters NOT BETWEEN 1 AND 300000 OR p_duration_seconds IS NULL OR p_duration_seconds NOT BETWEEN 1 AND 2999 OR p_pickup_at IS NULL OR NOT isfinite(p_pickup_at) OR p_pickup_at<now() + (CASE WHEN now() < timestamptz '2027-01-02 00:00:00+01' THEN interval '1 hour' ELSE interval '2 hours' END) THEN RAISE EXCEPTION 'Trajet ou horaire non éligible.' USING ERRCODE='22023'; END IF;
 SELECT jsonb_build_object('label',label,'make',make,'model',model,'year',year,'color',color,'transmission',transmission) INTO vehicle_data FROM public.customer_vehicles WHERE id=p_vehicle_id AND user_id=uid;
 IF NOT FOUND THEN RAISE EXCEPTION 'Ce véhicule n’appartient pas à ce compte.' USING ERRCODE='42501'; END IF;
 SELECT onboarding_answers INTO preference_data FROM public.customer_preferences WHERE user_id=uid;
 price:=(public.quote_my_ovr_booking(p_service_type,p_duration_seconds)->>'estimated_price_cents')::integer;
 IF price IS NULL OR price NOT BETWEEN 50 AND 999999 THEN RAISE EXCEPTION 'Montant non disponible.' USING ERRCODE='22023'; END IF;
 INSERT INTO public.customer_bookings(user_id,vehicle_id,service_type,status,origin_label,destination_label,origin_point,destination_point,route_geometry,distance_meters,duration_seconds,estimated_price_cents,pickup_at,allow_foldable_transport,vehicle_snapshot,customer_first_name,customer_last_name,customer_email,customer_phone,preferred_valet,additional_info,terms_accepted_at,terms_version,privacy_accepted_at,privacy_version,payment_method,payment_status,paid_draft_key)
 VALUES(uid,p_vehicle_id,p_service_type,'pending_payment',btrim(p_origin_label),btrim(p_destination_label),p_origin_point,p_destination_point,p_route_geometry,p_distance_meters,p_duration_seconds,price,p_pickup_at,coalesce(p_allow_foldable_transport,false),vehicle_data,coalesce(profile_data.first_name,''),coalesce(profile_data.last_name,''),coalesce(profile_data.email,''),coalesce(profile_data.phone,''),coalesce(preference_data->>'valet_gender','no_preference'),clean_info,now(),p_terms_version,now(),p_privacy_version,'card_online','pending_online',p_idempotency_key) RETURNING * INTO b;
 RETURN jsonb_build_object('id',b.id,'status',b.status,'payment_status',b.payment_status);
END $function$;

CREATE OR REPLACE FUNCTION public.quote_my_ovr_booking(p_service_type text, p_duration_seconds integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare price integer;
begin
  if auth.uid() is null or auth.role()<>'authenticated' or not exists(select 1 from public.user_roles where user_id=auth.uid() and role='customer') then raise exception 'My OVR customer account required.' using errcode='42501'; end if;
  if p_service_type not in ('personal_return','vehicle_only') then raise exception 'Service type is invalid.' using errcode='22023'; end if;
  if p_duration_seconds is null or p_duration_seconds < 1 or p_duration_seconds >= 3000 then return jsonb_build_object('eligible',false,'duration_seconds',p_duration_seconds,'estimated_price_cents',null); end if;
  price:=public.ovr_route_price_for_duration(p_duration_seconds);
  if price is null then raise exception 'Route pricing is not configured.' using errcode='55000'; end if;
  return jsonb_build_object('eligible',true,'duration_seconds',p_duration_seconds,'estimated_price_cents',price);
end;
$function$;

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
 IF NOT FOUND OR b.cash_booking_key IS NOT NULL OR b.status NOT IN ('pending_payment','pending_validation','under_review') OR b.service_type NOT IN ('personal_return','vehicle_only') OR b.pickup_at<=now()+interval '45 minutes' THEN RETURN NULL; END IF;
 draft:=b.status='pending_payment';
 IF draft AND private.myovr_reveillon_capacity_active(b.pickup_at) THEN
   PERFORM pg_catalog.pg_advisory_xact_lock(20261231,2027);
   IF NOT private.myovr_reveillon_slot_available(b.pickup_at,b.duration_seconds,b.id) THEN RETURN NULL; END IF;
 END IF;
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
END $function$;

CREATE OR REPLACE FUNCTION public.quote_my_ovr_booking_snapshot(p_booking_id uuid, p_duration_seconds integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE b public.customer_bookings; grid jsonb; price integer;
BEGIN
 IF auth.uid() IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' OR NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=auth.uid() AND role='customer') THEN RAISE EXCEPTION 'Compte myOVR requis.' USING ERRCODE='42501'; END IF;
 SELECT * INTO b FROM public.customer_bookings WHERE id=p_booking_id AND user_id=auth.uid() AND service_type IN ('personal_return','vehicle_only');
 IF NOT FOUND THEN RAISE EXCEPTION 'Réservation non accessible.' USING ERRCODE='42501'; END IF;
 IF p_duration_seconds IS NULL OR p_duration_seconds NOT BETWEEN 1 AND 2999 THEN RETURN jsonb_build_object('eligible',false,'duration_seconds',p_duration_seconds,'estimated_price_cents',null); END IF;
 SELECT rates INTO grid FROM myovr_tariff_private.booking_rate_snapshots WHERE booking_id=b.id;
 IF grid IS NULL THEN
  -- Historic production schedule before this migration; no reprice, same independent route check.
  price:=CASE WHEN p_duration_seconds<900 THEN 1490 WHEN p_duration_seconds<=1200 THEN 2490 WHEN p_duration_seconds<=1740 THEN 3990 ELSE 6900 END;
 ELSE
  SELECT (x->>'amount_cents')::integer INTO price FROM jsonb_array_elements(grid) x
  WHERE p_duration_seconds BETWEEN (x->>'min_seconds')::integer AND coalesce((x->>'max_seconds')::integer,2147483647);
 END IF;
 RETURN jsonb_build_object('eligible',price IS NOT NULL,'duration_seconds',p_duration_seconds,'estimated_price_cents',price);
END $function$;

CREATE OR REPLACE FUNCTION public.ovr_driver_myovr_assigned_missions()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_driver uuid:=auth.uid();
begin
 if v_driver is null or not coalesce(public.ovr_driver_secret_unlocked(),false)
    or not coalesce(ovr_driver_dispatch.driver_eligible(v_driver),false)
    or not exists(select 1 from public.ovr_driver_profiles p where p.user_id=v_driver and p.archived_at is null)
 then raise exception 'Profil chauffeur actif requis' using errcode='42501';end if;
 -- Only actual owner assignments; do not share the new-offer LIMIT or gates.
 -- All unresolved own missions remain visible; recent completed (50) are
 -- retained read-only with no route, portrait or payment details. Cancel/refusal history only.
 return (
  select coalesce(jsonb_agg((CASE WHEN d.service_type='vehicle_only' AND d.booking_status IN ('accepted','in_progress') THEN to_jsonb(d) ELSE to_jsonb(d)-'key_pickup_address'-'key_pickup_contact'-'key_pickup_phone' END) order by (d.booking_status='completed') asc,(d.booking_status='in_progress') desc,
    case when d.booking_status='completed' then d.pickup_at end desc nulls last,
    case when d.booking_status<>'completed' then d.pickup_at end asc nulls last,d.booking_id),'[]'::jsonb)
  from (
     select b.id as booking_id,b.reservation_number,b.pickup_at,
       case when b.status<>'completed' then b.origin_label else null end as origin_label,
       case when b.status<>'completed' then b.destination_label else null end as destination_label,b.service_type,
       b.status as booking_status,b.distance_meters,b.duration_seconds,b.created_at,
       case when b.service_type='vehicle_only' and b.status in ('accepted','in_progress') and starts_with(split_part(b.additional_info,E'\n',1),'Adresse de récupération des clés : ') then nullif(btrim(substr(split_part(b.additional_info, E'\n', 1),char_length('Adresse de récupération des clés : ')+1)),'') end as key_pickup_address,
       case when b.service_type='vehicle_only' and b.status in ('accepted','in_progress') and starts_with(split_part(b.additional_info,E'\n',2),'Personne qui remettra les clés : ') then nullif(btrim(substr(split_part(b.additional_info, E'\n', 2),char_length('Personne qui remettra les clés : ')+1)),'') end as key_pickup_contact,
       case when b.service_type='vehicle_only' and b.status in ('accepted','in_progress') and starts_with(split_part(b.additional_info,E'\n',3),'Téléphone de remise des clés : ') then nullif(btrim(substr(split_part(b.additional_info, E'\n', 3),char_length('Téléphone de remise des clés : ')+1)),'') end as key_pickup_phone,
       (b.status='in_progress' and exists(select 1 from ovr_driver_dispatch.trip_inspections ti where ti.booking_id=b.id and ti.driver_id=v_driver and ti.started_at is not null and ti.before_photos is not null)) as pickup_validated,
       case when b.status<>'completed' and b.cash_booking_fixed then b.payment_method else null end as payment_method,
       case when b.status<>'completed' and b.cash_booking_fixed then b.payment_status else null end as payment_status,
       case when b.status<>'completed' and b.cash_booking_fixed then b.estimated_price_cents else null end as estimated_price_cents,
       case when b.status<>'completed' and b.cash_booking_fixed then b.amount_paid_cents else null end as amount_paid_cents,
       'accepted'::text as state,
       coalesce(i.assignment_source='admin',false) as assigned_by_admin,'myovr'::text as source,
       case when b.status<>'completed' then (select p.avatar_path from public.profiles p join ovr_driver_dispatch.customer_live_portrait_consent c on c.user_id=p.id and c.enabled where p.id=b.user_id and p.account_status='active' and p.avatar_path ~ ('^'||p.id::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|png|webp)$')) else null end as customer_avatar_path
     from ovr_driver_dispatch.responses i
     join public.customer_bookings b on b.id=i.booking_id
     where i.driver_id=v_driver and i.decision='accepted'
       and (b.status in ('pending_validation','under_review','accepted','in_progress')
         or (b.status='completed' and b.id in (
           select c.id from ovr_driver_dispatch.responses ri join public.customer_bookings c on c.id=ri.booking_id
           where ri.driver_id=v_driver and ri.decision='accepted' and c.status='completed'
           order by c.pickup_at desc,c.id limit 50)))
  ) d
 );
end $function$;

CREATE OR REPLACE FUNCTION public.ovr_driver_trip_inspection(p_booking_id uuid, p_action text DEFAULT 'read'::text, p_payload jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare d uuid:=auth.uid(); b public.customer_bookings; i ovr_driver_dispatch.trip_inspections; details jsonb; files jsonb; phase text; slot text; path text; prefix text; incident_text text; investigation boolean; pending jsonb; t timestamptz;
begin
 if d is null or not coalesce(public.ovr_driver_secret_unlocked(),false) or not coalesce(ovr_driver_dispatch.driver_eligible(d),false) then raise exception 'Profil chauffeur actif requis' using errcode='42501';end if;
 select * into b from public.customer_bookings x where x.id=p_booking_id and x.status in ('accepted','in_progress','completed') and exists(select 1 from ovr_driver_dispatch.responses r where r.booking_id=x.id and r.driver_id=d and r.decision='accepted') for update;
 if not found then raise exception 'Réservation indisponible' using errcode='42501';end if;
 perform 1 from ovr_driver_dispatch.responses r where r.booking_id=b.id and r.driver_id=d and r.decision='accepted' for share;
 if not found then raise exception 'Réservation indisponible' using errcode='42501';end if;
 select * into i from ovr_driver_dispatch.trip_inspections where booking_id=b.id and driver_id=d for update;
 details:=jsonb_build_object('booking_id',b.id,'reference',b.reservation_number,'first_name',coalesce(nullif(btrim(b.customer_first_name),''),'Non renseigné'),'origin',b.origin_label,'destination',b.destination_label,'pickup_at',b.pickup_at,'service_type',b.service_type);
 if b.service_type='vehicle_only' and b.status<>'completed' then
  details:=details || jsonb_build_object('key_pickup_address',case when starts_with(split_part(b.additional_info,E'\n',1),'Adresse de récupération des clés : ') then nullif(btrim(substr(split_part(b.additional_info, E'\n', 1),char_length('Adresse de récupération des clés : ')+1)),'') end,'key_pickup_contact',case when starts_with(split_part(b.additional_info,E'\n',2),'Personne qui remettra les clés : ') then nullif(btrim(substr(split_part(b.additional_info, E'\n', 2),char_length('Personne qui remettra les clés : ')+1)),'') end,'key_pickup_phone',case when starts_with(split_part(b.additional_info,E'\n',3),'Téléphone de remise des clés : ') then nullif(btrim(substr(split_part(b.additional_info, E'\n', 3),char_length('Téléphone de remise des clés : ')+1)),'') end);
 end if;
 if p_action='confirm' then
  if i.stage is null then
   if b.status<>'accepted' or p_payload->'confirmed' is distinct from 'true'::jsonb or p_payload->'details' is distinct from details or (case when b.service_type='vehicle_only' then coalesce(details->>'key_pickup_contact','')='' or coalesce(details->>'key_pickup_address','')='' else coalesce(nullif(btrim(b.customer_first_name),''),'')='' end) then raise exception 'Informations à confirmer de nouveau' using errcode='22023';end if;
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
end $function$;
