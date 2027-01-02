-- Transactional synthetic fixture test; run as database owner. No live sales data.
BEGIN;

CREATE TEMP TABLE pos_audit_fixture(id bigint PRIMARY KEY,stock integer,note text,updated_at timestamptz);
CREATE TRIGGER pos_audit_fixture_change AFTER INSERT OR UPDATE ON pos_audit_fixture
FOR EACH ROW EXECUTE FUNCTION private.pos_record_audit('products','id');
DO $test$
DECLARE
  fake uuid:=pg_catalog.gen_random_uuid();
  fake_session uuid:=pg_catalog.gen_random_uuid();
  admin_id uuid;
  capture_id uuid;
  capture_session uuid;
  n integer;
  audit_count integer;
  audit_update text[];
BEGIN
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',fake,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',fake::text,true);
  INSERT INTO pg_temp.pos_audit_fixture VALUES (987654321,1,'SYNTHETIC_TEST_VALUE',now());
  UPDATE pg_temp.pos_audit_fixture SET updated_at=now()+interval '1 second' WHERE id=987654321;
  UPDATE pg_temp.pos_audit_fixture SET stock=2 WHERE id=987654321;
  SELECT count(*) INTO audit_count FROM private.pos_audit_events WHERE actor_id=fake AND entity_id='987654321';
  IF audit_count<>2 THEN RAISE EXCEPTION 'Audit event count incorrect: %',audit_count; END IF;
  SELECT changed_fields INTO audit_update FROM private.pos_audit_events WHERE actor_id=fake AND operation='UPDATE';
  IF audit_update IS DISTINCT FROM ARRAY['stock']::text[] THEN RAISE EXCEPTION 'Audit metadata incorrect'; END IF;
  IF EXISTS (SELECT 1 FROM private.pos_audit_events a WHERE actor_id=fake AND to_jsonb(a)::text LIKE '%SYNTHETIC_TEST_VALUE%') THEN RAISE EXCEPTION 'Audit leaked row contents'; END IF;
  FOR n IN 1..30 LOOP
    IF NOT donatello_security.take_atlas_quota(fake) THEN RAISE EXCEPTION 'Quota rejected request %',n; END IF;
  END LOOP;
  IF donatello_security.take_atlas_quota(fake) THEN RAISE EXCEPTION '31st Atlas request accepted'; END IF;
  UPDATE donatello_security.atlas_quota SET window_start=statement_timestamp()-interval '1 minute' WHERE actor_id=fake;
  IF NOT donatello_security.take_atlas_quota(fake) THEN RAISE EXCEPTION 'Quota window did not renew'; END IF;
  IF (SELECT request_count FROM donatello_security.atlas_quota WHERE actor_id=fake)<>1 THEN RAISE EXCEPTION 'Quota failed to reset'; END IF;
  IF has_table_privilege('authenticated','private.pos_audit_events','select') OR has_table_privilege('anon','private.pos_audit_events','select')
     OR has_table_privilege('service_role','private.pos_audit_events','insert') OR has_table_privilege('authenticated','donatello_security.atlas_quota','select')
     OR has_function_privilege('authenticated','donatello_security.take_atlas_quota(uuid)','execute')
     OR has_function_privilege('anon','public.donatello_atlas_allow_request()','execute') THEN RAISE EXCEPTION 'Security metadata unexpectedly exposed'; END IF;
  SELECT user_id INTO STRICT admin_id FROM public.pos_authorized_users WHERE role='admin' AND active;
  PERFORM set_config('request.jwt.claim.sub',admin_id::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin_id,'session_id',fake_session,'aal','aal2','role','authenticated')::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM public.donatello_atlas_allow_request();
    RAISE EXCEPTION 'Revoked session received quota';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM<>'Atlas no autorizado' THEN RAISE; END IF;
  END;
  EXECUTE 'RESET ROLE';
  SELECT m.user_id,s.id INTO capture_id,capture_session FROM atlas_capture_private.members m JOIN auth.sessions s ON s.user_id=m.user_id WHERE m.active AND (s.not_after IS NULL OR s.not_after>now()) LIMIT 1;
  IF capture_id IS NOT NULL THEN
    PERFORM set_config('request.jwt.claim.sub',capture_id::text,true);
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',capture_id,'session_id',capture_session,'aal','aal2','role','authenticated')::text,true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    BEGIN
      PERFORM public.donatello_atlas_allow_request();
      RAISE EXCEPTION 'Capture user received Atlas quota';
    EXCEPTION WHEN insufficient_privilege THEN
      IF SQLERRM<>'Atlas no autorizado' THEN RAISE; END IF;
    END;
    EXECUTE 'RESET ROLE';
  END IF;
  PERFORM set_config('request.jwt.claim.sub','',true);
  PERFORM set_config('request.jwt.claims','{}',true);
END;
$test$;

ROLLBACK;
SELECT 'audit_quota_production_passed' AS result;
