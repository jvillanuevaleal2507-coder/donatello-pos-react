-- Private, bounded security signals. No new access to operational records.
SET LOCAL lock_timeout='1500ms';
SET LOCAL statement_timeout='20s';
ALTER TABLE donatello_security.atlas_quota ADD COLUMN last_limit_hit timestamptz;

-- One row per administrator; record at most one limit hit per minute.
-- A delayed older request cannot reset a newer quota window.
CREATE OR REPLACE FUNCTION donatello_security.take_atlas_quota(p_actor uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path=''
AS $quota$
DECLARE
  bucket timestamptz:=pg_catalog.date_trunc('minute',pg_catalog.clock_timestamp());
  n integer;
BEGIN
  IF p_actor IS NULL THEN RETURN false; END IF;
  INSERT INTO donatello_security.atlas_quota AS q(actor_id,window_start,request_count)
  VALUES (p_actor,bucket,1)
  ON CONFLICT (actor_id) DO UPDATE SET window_start=EXCLUDED.window_start,
    request_count=CASE WHEN q.window_start=EXCLUDED.window_start THEN q.request_count+1 ELSE 1 END
  WHERE q.window_start<EXCLUDED.window_start
     OR (q.window_start=EXCLUDED.window_start AND q.request_count<30)
  RETURNING request_count INTO n;
  IF FOUND THEN RETURN true; END IF;
  UPDATE donatello_security.atlas_quota
    SET last_limit_hit=bucket
    WHERE actor_id=p_actor AND window_start=bucket AND request_count=30
      AND (last_limit_hit IS NULL OR last_limit_hit<bucket);
  RETURN false;
END;
$quota$;
REVOKE ALL ON FUNCTION donatello_security.take_atlas_quota(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Internal aggregation; no user IDs, IPs, customer data or event payloads leave this schema.
CREATE FUNCTION donatello_security.signal_counts(p_now timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=''
AS $counts$
  SELECT pg_catalog.jsonb_build_object(
    'checked_at', p_now,
    'role_changes', count(*) FILTER (WHERE a.entity='pos_authorized_users'),
    'fee_changes', count(*) FILTER (WHERE a.entity='pos_payment_fee_settings'),
    'product_deletions', count(*) FILTER (WHERE a.entity='products' AND a.operation='DELETE'
       AND a.occurred_at>p_now-interval '1 hour'),
    'quota_limited_accounts', (SELECT count(*) FROM donatello_security.atlas_quota q
       WHERE q.last_limit_hit>p_now-interval '24 hours' AND q.last_limit_hit<=p_now)
  ) FROM private.pos_audit_events a
  WHERE a.occurred_at>p_now-interval '24 hours' AND a.occurred_at<=p_now;
$counts$;
REVOKE ALL ON FUNCTION donatello_security.signal_counts(timestamptz) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION donatello_security.read_signals()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $read$
DECLARE actor uuid:=auth.uid();
BEGIN
  IF actor IS NULL OR coalesce(auth.jwt()->>'aal','')<>'aal2'
    OR NOT private.pos_live_session()
    OR NOT EXISTS (SELECT 1 FROM public.pos_authorized_users p WHERE p.user_id=actor AND p.active IS TRUE AND p.role='admin') THEN
    RAISE EXCEPTION 'Seguridad no autorizada' USING ERRCODE='42501';
  END IF;
  RETURN donatello_security.signal_counts(pg_catalog.statement_timestamp());
END;
$read$;
REVOKE ALL ON FUNCTION donatello_security.read_signals() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION donatello_security.read_signals() TO authenticated;
CREATE FUNCTION public.donatello_security_signals()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $rpc$ SELECT donatello_security.read_signals(); $rpc$;
REVOKE ALL ON FUNCTION public.donatello_security_signals() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.donatello_security_signals() TO authenticated;
