-- Temporary overnight capacity. Does not alter any existing booking.
CREATE TABLE IF NOT EXISTS private.myovr_reveillon_2027_exclusions (
 booking_id uuid PRIMARY KEY
);
ALTER TABLE private.myovr_reveillon_2027_exclusions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.myovr_reveillon_2027_exclusions FROM PUBLIC, anon, authenticated;
-- The production-only, user-confirmed test exclusion is stored in this private table; no booking identifiers are published in source control.
CREATE OR REPLACE FUNCTION private.myovr_reveillon_capacity_active(p_pickup timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT now() < timestamptz '2027-01-01 06:00:00+01' AND
 p_pickup >= timestamptz '2026-12-31 17:00:00+01' AND
 p_pickup < timestamptz '2027-01-01 06:00:00+01'
$$;
REVOKE ALL ON FUNCTION private.myovr_reveillon_capacity_active(timestamptz) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION private.myovr_reveillon_slot_available(p_pickup timestamptz,p_duration integer,p_exclude uuid DEFAULT NULL)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN NOT private.myovr_reveillon_capacity_active(p_pickup) THEN true
 WHEN p_duration IS NULL OR p_duration NOT BETWEEN 1 AND 2999 THEN false
 ELSE NOT EXISTS (
   WITH occupied AS MATERIALIZED (
       SELECT b.pickup_at AS starts,
         b.pickup_at + make_interval(secs=>coalesce(b.duration_seconds,2999)) + interval '30 minutes' AS ends
       FROM public.customer_bookings b
       WHERE b.id IS DISTINCT FROM p_exclude
         AND NOT EXISTS(SELECT 1 FROM private.myovr_reveillon_2027_exclusions x WHERE x.booking_id=b.id)
         AND (b.status IN ('pending_validation','under_review','accepted','in_progress','completed') OR
           (b.status='pending_payment' AND (b.payment_status='checkout_open' OR (b.payment_status='pending_online' AND b.created_at > now()-interval '5 minutes'))))
         AND b.pickup_at < p_pickup+make_interval(secs=>p_duration)+interval '30 minutes'
         AND b.pickup_at+make_interval(secs=>coalesce(b.duration_seconds,2999))+interval '30 minutes' > p_pickup
   ), moments AS (
       SELECT p_pickup AS at UNION SELECT greatest(starts,p_pickup) FROM occupied
   )
   SELECT 1 FROM moments m JOIN occupied o ON o.starts<=m.at AND o.ends>m.at
   GROUP BY m.at HAVING count(*)>=2
 ) END
$$;
REVOKE ALL ON FUNCTION private.myovr_reveillon_slot_available(timestamptz,integer,uuid) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION private.myovr_reveillon_enforce_capacity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE proposal timestamptz;
BEGIN
 IF NOT private.myovr_reveillon_capacity_active(NEW.pickup_at) OR
    NEW.status NOT IN ('pending_payment','pending_validation','under_review','accepted','in_progress') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
   IF NEW.pickup_at IS NOT DISTINCT FROM OLD.pickup_at AND NEW.duration_seconds IS NOT DISTINCT FROM OLD.duration_seconds THEN RETURN NEW; END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM private.myovr_reveillon_2027_exclusions x WHERE x.booking_id=NEW.id) THEN RETURN NEW; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(20261231,2027);
 IF NOT private.myovr_reveillon_slot_available(NEW.pickup_at,NEW.duration_seconds,NEW.id) THEN
   SELECT t INTO proposal FROM pg_catalog.generate_series(NEW.pickup_at+interval '30 minutes',NEW.pickup_at+interval '8 hours',interval '15 minutes') t
     WHERE private.myovr_reveillon_slot_available(t,NEW.duration_seconds,NEW.id) ORDER BY t LIMIT 1;
   IF proposal IS NOT NULL THEN
      RAISE EXCEPTION 'Ce créneau est complet. Prochain horaire disponible à vérifier : le % à %. Veuillez sélectionner ce nouvel horaire.',to_char(proposal AT TIME ZONE 'Europe/Paris','DD/MM'),to_char(proposal AT TIME ZONE 'Europe/Paris','HH24:MI') USING ERRCODE='22023';
   END IF;
   RAISE EXCEPTION 'Ce créneau est complet. Choisissez un horaire au moins 30 minutes plus tard.' USING ERRCODE='22023';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.myovr_reveillon_enforce_capacity() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER myovr_reveillon_capacity_guard BEFORE INSERT OR UPDATE OF pickup_at,duration_seconds ON public.customer_bookings FOR EACH ROW EXECUTE FUNCTION private.myovr_reveillon_enforce_capacity();
-- A draft that is not completed within five minutes releases its tentative hold.
-- Recheck and take the same transaction lock before activating or resuming Stripe.
DO $patch$
DECLARE f text; anchor text := $a$ draft:=b.status='pending_payment';$a$;
BEGIN
 SELECT pg_get_functiondef('public.myovr_stripe_checkout_begin(uuid,uuid)'::regprocedure) INTO f;
 IF strpos(f,anchor)=0 OR strpos(f,'private.myovr_reveillon_slot_available')>0 THEN RAISE EXCEPTION 'Unexpected checkout function definition'; END IF;
 EXECUTE replace(f,anchor,anchor||$extra$
 IF draft AND private.myovr_reveillon_capacity_active(b.pickup_at) THEN
   PERFORM pg_catalog.pg_advisory_xact_lock(20261231,2027);
   IF NOT private.myovr_reveillon_slot_available(b.pickup_at,b.duration_seconds,b.id) THEN RETURN NULL; END IF;
 END IF;$extra$);
END $patch$;
-- Authenticated read-only availability; no identifiers, addresses or private booking data are returned.
CREATE OR REPLACE FUNCTION public.myovr_reveillon_slots(p_date date,p_duration_seconds integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE blocked jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.user_roles r WHERE r.user_id=auth.uid() AND r.role='customer') THEN RAISE EXCEPTION 'Compte myOVR requis.' USING ERRCODE='42501'; END IF;
 IF p_date IS NULL OR p_duration_seconds IS NULL OR p_duration_seconds NOT BETWEEN 1 AND 2999 THEN RETURN jsonb_build_object('active',false,'blocked','[]'::jsonb); END IF;
 IF now() >= timestamptz '2027-01-01 06:00:00+01' OR p_date NOT IN (date '2026-12-31',date '2027-01-01') THEN RETURN jsonb_build_object('active',false,'blocked','[]'::jsonb); END IF;
 SELECT coalesce(jsonb_agg(to_char(slot AT TIME ZONE 'Europe/Paris','HH24:MI') ORDER BY slot),'[]'::jsonb) INTO blocked
 FROM (SELECT (p_date::timestamp + make_interval(mins=>m)) AT TIME ZONE 'Europe/Paris' AS slot FROM pg_catalog.generate_series(0,1425,15) m) s
 WHERE NOT private.myovr_reveillon_slot_available(slot,p_duration_seconds,NULL);
 RETURN jsonb_build_object('active',true,'blocked',blocked);
END $$;
REVOKE ALL ON FUNCTION public.myovr_reveillon_slots(date,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.myovr_reveillon_slots(date,integer) TO authenticated;

