-- Donatello: enforce live session validation alongside existing role and MFA checks.
-- No DML on orders, inventory, customers, auth users or sessions.
SET LOCAL lock_timeout = '1500ms';
SET LOCAL statement_timeout = '20s';
CREATE FUNCTION private.pos_live_session()
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $session$
DECLARE
  uid uuid := auth.uid();
  sid_text text := auth.jwt()->>'session_id';
  sid uuid;
BEGIN
  IF uid IS NULL OR sid_text IS NULL OR sid_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN false;
  END IF;
  sid := sid_text::uuid;
  RETURN EXISTS (
    SELECT 1 FROM auth.sessions s
    WHERE s.id=sid AND s.user_id=uid
      AND (s.not_after IS NULL OR s.not_after>pg_catalog.statement_timestamp())
  );
END;
$session$;
REVOKE ALL ON FUNCTION private.pos_live_session() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.pos_live_session() TO authenticated;

-- Preserve every existing RPC, body, ACL and owner. Refuse unexpected drift.
DO $patch$
DECLARE
  r record;
  definition text;
  marker text := $marker$  IF coalesce((SELECT auth.jwt()->>'aal'),'') <> 'aal2' THEN$marker$;
  inserted text := $guard$  IF NOT private.pos_live_session() THEN
    RAISE EXCEPTION 'Sesion POS revocada o vencida' USING ERRCODE='42501';
  END IF;
$guard$;
BEGIN
  IF EXISTS (SELECT 1 FROM private.pos_payment_pending) THEN
    RAISE EXCEPTION 'Cutover blocked: a financial operation is pending';
  END IF;
  FOR r IN SELECT * FROM (VALUES
    ('public.donatello_checkout_once(uuid,text,jsonb,numeric,numeric,text,text,numeric,date)','b7374d8336b8846883342b15551b21c8'),
    ('public.donatello_checkout_status(uuid)','c7297ac28921e4724f356281675f595c'),
    ('public.donatello_checkout_cancel(uuid)','fc777485aa4019fa049ab33fa2af32fa'),
    ('public.donatello_layaway_payment_once(uuid,bigint,numeric)','ea1420f959d908b9e329819dff272152'),
    ('public.donatello_payment_reserve(uuid,text,bigint)','7ee07e17e234b42a439a10293167208f'),
    ('public.donatello_payment_recover()','f96fa4f94914537dea9dc780d4cc187e'),
    ('public.donatello_payment_ack(uuid)','e2c3490d626c7faae7b9aeb8ee51ff6a'),
    ('public.donatello_cancel_layaway(bigint,text)','b30046209c70692e6181c3312d96567b')
  ) AS expected(signature,digest)
  LOOP
    definition := pg_catalog.pg_get_functiondef(r.signature::regprocedure);
    IF pg_catalog.md5(definition) IS DISTINCT FROM r.digest OR pg_catalog.strpos(definition, marker)=0
       OR pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,marker,''))<>pg_catalog.length(marker) THEN
      RAISE EXCEPTION 'Definition drift: %',r.signature;
    END IF;
    EXECUTE pg_catalog.replace(definition,marker,inserted||marker);
  END LOOP;
  IF pg_catalog.md5(pg_catalog.pg_get_functiondef('atlas_capture_private.allowed()'::regprocedure)) <> '3227b5db805c4a76650feea915578977' THEN
    RAISE EXCEPTION 'Definition drift: capture authorization';
  END IF;
END;
$patch$;

CREATE OR REPLACE FUNCTION atlas_capture_private.allowed()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $function$
  select private.pos_live_session() and auth.uid() is not null
    and exists (select 1 from atlas_capture_private.members m where m.user_id=auth.uid() and m.active)
    and not exists (select 1 from public.pos_authorized_users p where p.user_id=auth.uid() and p.active);
$function$;

-- Restrictive policies cannot grant new rights; only reduce existing permissions.
CREATE POLICY pos_live_session_gate ON public.products AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT private.pos_live_session())) WITH CHECK ((SELECT private.pos_live_session()));
CREATE POLICY pos_live_session_gate ON public.sales AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT private.pos_live_session())) WITH CHECK ((SELECT private.pos_live_session()));
CREATE POLICY pos_live_session_gate ON public.sale_items AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT private.pos_live_session())) WITH CHECK ((SELECT private.pos_live_session()));
CREATE POLICY pos_live_session_gate ON public.layaways AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT private.pos_live_session())) WITH CHECK ((SELECT private.pos_live_session()));
CREATE POLICY pos_live_session_gate ON public.layaway_payments AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT private.pos_live_session())) WITH CHECK ((SELECT private.pos_live_session()));
CREATE POLICY pos_live_session_gate ON public.atlas_product_intelligence AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT private.pos_live_session())) WITH CHECK ((SELECT private.pos_live_session()));
CREATE POLICY pos_live_session_gate ON public.pos_payment_fee_settings AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT private.pos_live_session())) WITH CHECK ((SELECT private.pos_live_session()));
CREATE POLICY pos_live_session_gate ON public.pos_authorized_users AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT private.pos_live_session())) WITH CHECK ((SELECT private.pos_live_session()));
CREATE POLICY pos_live_session_analytics ON public.catalog_analytics_events AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT private.pos_live_session()));
-- Public catalog inserts and anonymous/public image reads deliberately unchanged.
CREATE POLICY pos_live_session_image_insert ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((bucket_id NOT IN ('product-images','atlas-product-images') OR (SELECT private.pos_live_session())));
CREATE POLICY pos_live_session_image_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated USING ((bucket_id NOT IN ('product-images','atlas-product-images') OR (SELECT private.pos_live_session()))) WITH CHECK ((bucket_id NOT IN ('product-images','atlas-product-images') OR (SELECT private.pos_live_session())));
CREATE POLICY pos_live_session_image_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated USING ((bucket_id NOT IN ('product-images','atlas-product-images') OR (SELECT private.pos_live_session())));

DO $assertions$
DECLARE 
  v_admin uuid;
  v_cap uuid;
  v_sid uuid;
  v_fake uuid := pg_catalog.gen_random_uuid();
  v_claim jsonb;
  v_check text;
  v_rows bigint;
BEGIN
  SELECT user_id INTO STRICT v_admin FROM public.pos_authorized_users WHERE active AND role='admin';
  SELECT m.user_id,s.id INTO v_cap,v_sid FROM atlas_capture_private.members m JOIN auth.sessions s ON s.user_id=m.user_id
  WHERE m.active AND (s.not_after IS NULL OR s.not_after>statement_timestamp()) LIMIT 1;
  IF v_cap IS NULL THEN RAISE EXCEPTION 'No active capture session for positive check'; END IF;
  -- No new users/session rows/tokens. Claims are set only inside this SQL transaction.
  v_claim := jsonb_build_object('sub',v_cap,'session_id',v_sid,'aal','aal1','role','authenticated');
  PERFORM set_config('request.jwt.claims',v_claim::text,true);
  PERFORM set_config('request.jwt.claim.sub',v_cap::text,true);
  IF NOT private.pos_live_session() OR NOT atlas_capture_private.allowed() THEN RAISE EXCEPTION 'Valid restricted capture rejected'; END IF;
  EXECUTE 'SET LOCAL ROLE authenticated';
  IF NOT public.atlas_capture_can_upload('atlas/'||v_cap::text||'/'||v_fake::text||'/1.jpg') THEN RAISE EXCEPTION 'Valid capture upload rejected'; END IF;
  -- A valid session must resolve restrictive RLS without schema errors.
  PERFORM 1 FROM public.products LIMIT 1;
  EXECUTE 'RESET ROLE';
  -- A valid session for another user is not authorization.
  v_claim:=jsonb_build_object('sub',v_admin,'session_id',v_sid,'aal','aal2','role','authenticated');
  PERFORM set_config('request.jwt.claims',v_claim::text,true);
  PERFORM set_config('request.jwt.claim.sub',v_admin::text,true);
  IF private.pos_live_session() THEN RAISE EXCEPTION 'Mismatched session accepted'; END IF;
  PERFORM set_config('request.jwt.claims',(v_claim||jsonb_build_object('session_id','invalid'))::text,true);
  IF private.pos_live_session() THEN RAISE EXCEPTION 'Malformed session accepted'; END IF;
  PERFORM set_config('request.jwt.claims',(v_claim-'session_id')::text,true);
  IF private.pos_live_session() THEN RAISE EXCEPTION 'Missing session accepted'; END IF;
  PERFORM set_config('request.jwt.claims',(v_claim||jsonb_build_object('session_id',v_fake))::text,true);
  IF private.pos_live_session() THEN RAISE EXCEPTION 'Revoked session accepted'; END IF;
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO v_rows FROM public.pos_authorized_users WHERE user_id=v_admin;
  IF v_rows<>0 THEN RAISE EXCEPTION 'Revoked admin membership exposed'; END IF;
  SELECT count(*) INTO v_rows FROM public.products;
  IF v_rows<>0 THEN RAISE EXCEPTION 'Revoked admin inventory exposed'; END IF;
  FOREACH v_check IN ARRAY ARRAY[
    'SELECT public.donatello_checkout_once(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)',
    'SELECT public.donatello_checkout_status(NULL)',
    'SELECT public.donatello_checkout_cancel(NULL)',
    'SELECT public.donatello_layaway_payment_once(NULL,NULL,NULL)',
    'SELECT public.donatello_payment_reserve(NULL,NULL,NULL)',
    'SELECT public.donatello_payment_recover()',
    'SELECT public.donatello_payment_ack(NULL)',
    'SELECT public.donatello_cancel_layaway(NULL,NULL)'
  ] LOOP
    BEGIN
      EXECUTE v_check;
      RAISE EXCEPTION 'RPC accepted revoked session: %',v_check;
    EXCEPTION WHEN insufficient_privilege THEN
      IF SQLERRM <> 'Sesion POS revocada o vencida' THEN RAISE; END IF;
    END;
  END LOOP;
  EXECUTE 'RESET ROLE';
  -- Revoked capture session cannot even quote or authorize an image upload.
  PERFORM set_config('request.jwt.claim.sub',v_cap::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',v_cap,'session_id',v_fake,'aal','aal1','role','authenticated')::text,true);
  IF atlas_capture_private.allowed() THEN RAISE EXCEPTION 'Revoked capture accepted'; END IF;
  EXECUTE 'SET LOCAL ROLE authenticated';
  IF public.atlas_capture_can_upload('atlas/'||v_cap::text||'/'||v_fake::text||'/1.jpg') THEN RAISE EXCEPTION 'Revoked capture upload accepted'; END IF;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.sub','',true);
  PERFORM set_config('request.jwt.claims','{}',true);
  EXECUTE 'SET LOCAL ROLE anon';
  PERFORM 1 FROM public.products LIMIT 1;
  EXECUTE 'RESET ROLE';
  IF has_schema_privilege('authenticated','private','USAGE') OR has_function_privilege('anon','private.pos_live_session()','EXECUTE') THEN RAISE EXCEPTION 'Unexpected helper exposure'; END IF;
END;
$assertions$;
