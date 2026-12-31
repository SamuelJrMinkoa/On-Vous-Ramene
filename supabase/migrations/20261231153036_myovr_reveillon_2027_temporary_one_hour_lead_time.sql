-- Directly scoped, reversible exception for the 2026/2027 réveillon.
-- New requests only. Existing bookings, payment state, dispatch, privileges and all other rules are unchanged.
DO $ovr$
DECLARE r record; original text; rewritten text; changed integer := 0;
BEGIN
  FOR r IN
    SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.prokind='f'
      AND p.proname IN ('create_my_ovr_booking','create_my_ovr_cash_booking','create_my_ovr_paid_booking_draft')
      AND p.prosrc ~ $rx$now\(\)[[:space:]]*\+[[:space:]]*interval '2 hours'$rx$
  LOOP
    original := pg_get_functiondef(r.oid);
    IF regexp_count(original,$rx$now\(\)[[:space:]]*\+[[:space:]]*interval '2 hours'$rx$) <> 1 THEN
      RAISE EXCEPTION 'Unexpected number of booking lead-time checks';
    END IF;
    rewritten := regexp_replace(original,
      $rx$now\(\)[[:space:]]*\+[[:space:]]*interval '2 hours'$rx$,
      $replacement$now() + (CASE WHEN now() < timestamptz '2027-01-02 00:00:00+01' THEN interval '1 hour' ELSE interval '2 hours' END)$replacement$);
    rewritten := replace(rewritten,
      $old$raise exception 'Pickup must be booked at least 2 hours ahead.'$old$,
      $new$raise exception 'Pickup must be booked at least % hour(s) ahead.', (CASE WHEN now() < timestamptz '2027-01-02 00:00:00+01' THEN 1 ELSE 2 END)$new$);
    IF rewritten = original THEN RAISE EXCEPTION 'Booking lead-time replacement did not apply'; END IF;
    EXECUTE rewritten;
    changed := changed + 1;
  END LOOP;
  IF changed <> 4 THEN RAISE EXCEPTION 'Expected exactly four booking functions, found %', changed; END IF;
END
$ovr$;
