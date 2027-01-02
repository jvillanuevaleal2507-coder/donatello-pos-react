BEGIN;
-- Run only inside a transaction; all events and quota rows are synthetic.
DO $test$
DECLARE
  fake uuid:=pg_catalog.gen_random_uuid();
  fake_session uuid:=pg_catalog.gen_random_uuid();
  admin_id uuid;
  capture_id uuid;
  capture_session uuid;
  fixture_time timestamptz:='2000-01-01 12:00:00+00';
  result jsonb;
  n integer;
  hit timestamptz;
  bucket timestamptz;
BEGIN
  INSERT INTO private.pos_audit_events(occurred_at,actor_id,actor_source,entity,operation,entity_id)
  VALUES (fixture_time,fake,'authenticated','pos_authorized_users','UPDATE',fake::text),
         (fixture_time,fake,'authenticated','pos_payment_fee_settings','UPDATE','87654321'),
         (fixture_time,fake,'authenticated','products','DELETE','87654321'),
         (fixture_time-interval '2 hours',fake,'authenticated','products','DELETE','87654322'),
         (fixture_time-interval '25 hours',fake,'authenticated','pos_authorized_users','UPDATE',fake::text),
         (fixture_time+interval '1 minute',fake,'authenticated','products','DELETE','87654323');
  INSERT INTO donatello_security.atlas_quota(actor_id,window_start,request_count,last_limit_hit)
  VALUES(fake,fixture_time,30,fixture_time);
  result:=donatello_security.signal_counts(fixture_time);
  IF result->>'role_changes'<>'1' OR result->>'fee_changes'<>'1' OR result->>'product_deletions'<>'1'
     OR result->>'quota_limited_accounts'<>'1' OR (SELECT count(*) FROM jsonb_object_keys(result))<>5
     OR result::text LIKE '%'||fake::text||'%' THEN RAISE EXCEPTION 'Security aggregate leaked or miscounted data'; END IF;
  IF NOT donatello_security.take_atlas_quota(fake) THEN RAISE EXCEPTION 'Quota window did not renew'; END IF;
  FOR n IN 2..30 LOOP
    IF NOT donatello_security.take_atlas_quota(fake) THEN RAISE EXCEPTION 'Unexpected quota denial at %',n; END IF;
  END LOOP;
  IF donatello_security.take_atlas_quota(fake) THEN RAISE EXCEPTION '31st request allowed'; END IF;
  SELECT last_limit_hit,window_start INTO hit,bucket FROM donatello_security.atlas_quota WHERE actor_id=fake;
  IF hit IS DISTINCT FROM bucket THEN RAISE EXCEPTION 'Missing quota alert'; END IF;
  IF donatello_security.take_atlas_quota(fake) THEN RAISE EXCEPTION '32nd request allowed'; END IF;
  IF (SELECT last_limit_hit FROM donatello_security.atlas_quota WHERE actor_id=fake) IS DISTINCT FROM hit
     THEN RAISE EXCEPTION 'Quota alert incorrectly repeated'; END IF;
  IF has_function_privilege('anon','public.donatello_security_signals()','execute')
     OR has_function_privilege('authenticated','donatello_security.signal_counts(timestamptz)','execute')
     OR has_table_privilege('authenticated','private.pos_audit_events','select')
     OR has_table_privilege('authenticated','donatello_security.atlas_quota','select')
     THEN RAISE EXCEPTION 'Unexpected access to private security records'; END IF;
  SELECT user_id INTO admin_id FROM public.pos_authorized_users WHERE role='admin' AND active LIMIT 1;
  IF admin_id IS NULL THEN RAISE EXCEPTION 'No active admin to verify revocation guard'; END IF;
  PERFORM set_config('request.jwt.claim.sub',admin_id::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin_id,'session_id',fake_session,'aal','aal2','role','authenticated')::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM public.donatello_security_signals();
    RAISE EXCEPTION 'Revoked session read signals';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM<>'Seguridad no autorizada' THEN RAISE; END IF;
  END;
  EXECUTE 'RESET ROLE';
  SELECT m.user_id,s.id INTO capture_id,capture_session FROM atlas_capture_private.members m JOIN auth.sessions s ON s.user_id=m.user_id WHERE m.active AND (s.not_after IS NULL OR s.not_after>now()) LIMIT 1;
  IF capture_id IS NOT NULL THEN
    PERFORM set_config('request.jwt.claim.sub',capture_id::text,true);
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',capture_id,'session_id',capture_session,'aal','aal2','role','authenticated')::text,true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    BEGIN
      PERFORM public.donatello_security_signals();
      RAISE EXCEPTION 'Capture read signals';
    EXCEPTION WHEN insufficient_privilege THEN
      IF SQLERRM<>'Seguridad no autorizada' THEN RAISE; END IF;
    END;
    EXECUTE 'RESET ROLE';
  END IF;
  PERFORM set_config('request.jwt.claim.sub','',true);
  PERFORM set_config('request.jwt.claims','{}',true);
END;
$test$;

ROLLBACK;
SELECT 'security_signals_test_passed' AS result;
