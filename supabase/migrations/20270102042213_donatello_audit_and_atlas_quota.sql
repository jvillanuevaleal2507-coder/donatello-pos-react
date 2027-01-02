-- Private successful-mutation audit and server-enforced Atlas quota.
SET LOCAL lock_timeout='1500ms';
SET LOCAL statement_timeout='20s';
CREATE TABLE private.pos_audit_events (
  event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  tx_id bigint NOT NULL DEFAULT pg_catalog.txid_current(),
  actor_id uuid,
  actor_source text NOT NULL CHECK (actor_source IN ('authenticated','service','database')),
  entity text NOT NULL CHECK (entity IN ('products','sales','sale_items','layaways','layaway_payments','atlas_product_intelligence','pos_payment_fee_settings','pos_authorized_users')),
  operation text NOT NULL CHECK (operation IN ('INSERT','UPDATE','DELETE')),
  entity_id text CHECK (entity_id IS NULL OR entity_id ~ '^[0-9a-fA-F-]{1,36}$'),
  changed_fields text[] NOT NULL DEFAULT '{}'
);
ALTER TABLE private.pos_audit_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.pos_audit_events FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE private.pos_audit_events_event_id_seq FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX pos_audit_events_recent ON private.pos_audit_events(occurred_at DESC,event_id DESC);
CREATE FUNCTION private.pos_record_audit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $audit$
DECLARE
  old_row jsonb;
  new_row jsonb;
  target text;
  fields text[] := '{}';
  actor uuid := auth.uid();
  source text;
BEGIN
  IF TG_NARGS<>2 OR TG_ARGV[0] NOT IN ('products','sales','sale_items','layaways','layaway_payments','atlas_product_intelligence','pos_payment_fee_settings','pos_authorized_users') OR TG_ARGV[1] NOT IN ('id','user_id') THEN
    RAISE EXCEPTION 'Unexpected audit trigger configuration';
  END IF;
  IF TG_OP<>'INSERT' THEN old_row:=pg_catalog.to_jsonb(OLD); END IF;
  IF TG_OP<>'DELETE' THEN new_row:=pg_catalog.to_jsonb(NEW); END IF;
  IF TG_OP='UPDATE' THEN
    SELECT coalesce(pg_catalog.array_agg(k ORDER BY k),'{}'::text[]) INTO fields
    FROM pg_catalog.jsonb_object_keys(new_row) AS k
    WHERE k NOT IN ('updated_at') AND (old_row->k) IS DISTINCT FROM (new_row->k);
    IF pg_catalog.cardinality(fields)=0 THEN RETURN NEW; END IF;
  END IF;
  target:=coalesce(new_row,old_row)->>TG_ARGV[1];
  IF target IS NOT NULL AND target !~ '^[0-9a-fA-F-]{1,36}$' THEN target:=NULL; END IF;
  source:=CASE WHEN actor IS NOT NULL THEN 'authenticated'
      WHEN auth.jwt()->>'role'='service_role' THEN 'service' ELSE 'database' END;
  INSERT INTO private.pos_audit_events(actor_id,actor_source,entity,operation,entity_id,changed_fields)
  VALUES(actor,source,TG_ARGV[0],TG_OP,target,fields);
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$audit$;
REVOKE ALL ON FUNCTION private.pos_record_audit() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER pos_audit_mutation AFTER INSERT OR UPDATE OR DELETE ON public.products FOR EACH ROW EXECUTE FUNCTION private.pos_record_audit('products','id');
CREATE TRIGGER pos_audit_mutation AFTER INSERT OR UPDATE OR DELETE ON public.sales FOR EACH ROW EXECUTE FUNCTION private.pos_record_audit('sales','id');
CREATE TRIGGER pos_audit_mutation AFTER INSERT OR UPDATE OR DELETE ON public.sale_items FOR EACH ROW EXECUTE FUNCTION private.pos_record_audit('sale_items','id');
CREATE TRIGGER pos_audit_mutation AFTER INSERT OR UPDATE OR DELETE ON public.layaways FOR EACH ROW EXECUTE FUNCTION private.pos_record_audit('layaways','id');
CREATE TRIGGER pos_audit_mutation AFTER INSERT OR UPDATE OR DELETE ON public.layaway_payments FOR EACH ROW EXECUTE FUNCTION private.pos_record_audit('layaway_payments','id');
CREATE TRIGGER pos_audit_mutation AFTER INSERT OR UPDATE OR DELETE ON public.atlas_product_intelligence FOR EACH ROW EXECUTE FUNCTION private.pos_record_audit('atlas_product_intelligence','id');
CREATE TRIGGER pos_audit_mutation AFTER INSERT OR UPDATE OR DELETE ON public.pos_payment_fee_settings FOR EACH ROW EXECUTE FUNCTION private.pos_record_audit('pos_payment_fee_settings','id');
CREATE TRIGGER pos_audit_mutation AFTER INSERT OR UPDATE OR DELETE ON public.pos_authorized_users FOR EACH ROW EXECUTE FUNCTION private.pos_record_audit('pos_authorized_users','user_id');

-- Non-exposed schema. Only the authenticated wrapper has limited execute access.
CREATE SCHEMA donatello_security;
REVOKE ALL ON SCHEMA donatello_security FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA donatello_security TO authenticated;
CREATE TABLE donatello_security.atlas_quota (
  actor_id uuid PRIMARY KEY,
  window_start timestamptz NOT NULL,
  request_count integer NOT NULL CHECK (request_count BETWEEN 1 AND 30)
);
ALTER TABLE donatello_security.atlas_quota ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE donatello_security.atlas_quota FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION donatello_security.take_atlas_quota(p_actor uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path=''
AS $quota$
DECLARE
  bucket timestamptz:=pg_catalog.date_trunc('minute',pg_catalog.statement_timestamp());
  n integer;
BEGIN
  IF p_actor IS NULL THEN RETURN false; END IF;
  INSERT INTO donatello_security.atlas_quota AS q(actor_id,window_start,request_count)
  VALUES (p_actor,bucket,1)
  ON CONFLICT (actor_id) DO UPDATE SET window_start=EXCLUDED.window_start,
      request_count=CASE WHEN q.window_start=EXCLUDED.window_start THEN q.request_count+1 ELSE 1 END
  WHERE q.window_start<>EXCLUDED.window_start OR q.request_count<30
  RETURNING request_count INTO n;
  RETURN FOUND;
END;
$quota$;
REVOKE ALL ON FUNCTION donatello_security.take_atlas_quota(uuid) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION donatello_security.allow_atlas_request()
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $allow$
DECLARE actor uuid:=auth.uid();
BEGIN
  IF actor IS NULL OR coalesce(auth.jwt()->>'aal','')<>'aal2'
     OR NOT private.pos_live_session()
     OR NOT EXISTS (SELECT 1 FROM public.pos_authorized_users p WHERE p.user_id=actor AND p.active IS TRUE AND p.role='admin') THEN
    RAISE EXCEPTION 'Atlas no autorizado' USING ERRCODE='42501';
  END IF;
  RETURN donatello_security.take_atlas_quota(actor);
END;
$allow$;
REVOKE ALL ON FUNCTION donatello_security.allow_atlas_request() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION donatello_security.allow_atlas_request() TO authenticated;
CREATE FUNCTION public.donatello_atlas_allow_request()
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $rpc$ SELECT donatello_security.allow_atlas_request(); $rpc$;
REVOKE ALL ON FUNCTION public.donatello_atlas_allow_request() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.donatello_atlas_allow_request() TO authenticated;
