-- STAGED ONLY: test in an isolated instance and confirm enrollment, login,
-- recovery, checkout, layaways and rollback before any production cutover.
-- The locked-in hashes are operational drift checks, not security credentials.
BEGIN;
DO $mfa$
DECLARE
  r record; definition text; marker text; body_pos integer;
  gate text := $guard$  IF coalesce((SELECT auth.jwt()->>'aal'),'') <> 'aal2' THEN
    RAISE EXCEPTION 'Segundo factor POS requerido' USING ERRCODE='42501';
  END IF;
$guard$;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.pos_authorized_users WHERE active IS TRUE AND role='admin')
    OR EXISTS (
      SELECT 1 FROM public.pos_authorized_users p
      WHERE p.active IS TRUE AND p.role='admin'
        AND NOT EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=p.user_id
                        AND f.factor_type='totp' AND f.status='verified')
    ) THEN
    RAISE EXCEPTION 'MFA cutover blocked: every active admin must first enroll and verify TOTP';
  END IF;
  -- Preserve the exact existing implementations, permissions and owner.
  FOR r IN SELECT * FROM (VALUES
    ('public.donatello_checkout_once(uuid,text,jsonb,numeric,numeric,text,text,numeric,date)','83e0f4fd5b6cf4bfb5891b7ca0c4cfd6'),
    ('public.donatello_checkout_status(uuid)','43d22ac3dfb6b1028d714d7941b9f9a5'),
    ('public.donatello_checkout_cancel(uuid)','ace6771ac29f332451f07c2e434991fe'),
    ('public.donatello_layaway_payment_once(uuid,bigint,numeric)','09542088f6912274939ca0874e048d7c'),
    ('public.donatello_payment_reserve(uuid,text,bigint)','d0ef27be95cb66e5dfc0a945c3374df4'),
    ('public.donatello_payment_recover()','129e9603667a675939d4af8cc2dbe5d8'),
    ('public.donatello_payment_ack(uuid)','6bb682fb1b61ee4452b8951b5cd346d0'),
    ('public.donatello_cancel_layaway(bigint,text)','e56e8a1c35d9975429244354305cc854')
    ) AS expected(signature,digest)
  LOOP
    definition := pg_catalog.pg_get_functiondef(r.signature::regprocedure);
    IF pg_catalog.md5(definition) IS DISTINCT FROM r.digest THEN
      RAISE EXCEPTION 'Definition drift: %',r.signature;
    END IF;
    marker := E'\nBEGIN\n';
    body_pos := pg_catalog.strpos(definition,marker);
    IF body_pos=0 THEN
      marker:=E'\nbegin\n'; body_pos:=pg_catalog.strpos(definition,marker);
    END IF;
    IF body_pos=0 THEN RAISE EXCEPTION 'Missing function body marker: %',r.signature; END IF;
    EXECUTE pg_catalog.substr(definition,1,body_pos+pg_catalog.length(marker)-1)
      || gate || pg_catalog.substr(definition,body_pos+pg_catalog.length(marker));
  END LOOP;
END;
$mfa$;

CREATE POLICY pos_admin_mfa_gate ON public.products AS RESTRICTIVE FOR ALL TO authenticated
USING ((coalesce((SELECT auth.jwt()->>'aal'),'')='aal2' OR NOT EXISTS (SELECT 1 FROM public.pos_authorized_users p WHERE p.user_id=(SELECT auth.uid()) AND p.active IS TRUE AND p.role='admin'))) WITH CHECK ((coalesce((SELECT auth.jwt()->>'aal'),'')='aal2' OR NOT EXISTS (SELECT 1 FROM public.pos_authorized_users p WHERE p.user_id=(SELECT auth.uid()) AND p.active IS TRUE AND p.role='admin')));
CREATE POLICY pos_admin_mfa_gate ON public.sales AS RESTRICTIVE FOR ALL TO authenticated
USING ((coalesce((SELECT auth.jwt()->>'aal'),'')='aal2' OR NOT EXISTS (SELECT 1 FROM public.pos_authorized_users p WHERE p.user_id=(SELECT auth.uid()) AND p.active IS TRUE AND p.role='admin'))) WITH CHECK ((coalesce((SELECT auth.jwt()->>'aal'),'')='aal2' OR NOT EXISTS (SELECT 1 FROM public.pos_authorized_users p WHERE p.user_id=(SELECT auth.uid()) AND p.active IS TRUE AND p.role='admin')));
CREATE POLICY pos_admin_mfa_gate ON public.sale_items AS RESTRICTIVE FOR ALL TO authenticated
USING ((coalesce((SELECT auth.jwt()->>'aal'),'')='aal2' OR NOT EXISTS (SELECT 1 FROM public.pos_authorized_users p WHERE p.user_id=(SELECT auth.uid()) AND p.active IS TRUE AND p.role='admin'))) WITH CHECK ((coalesce((SELECT auth.jwt()->>'aal'),'')='aal2' OR NOT EXISTS (SELECT 1 FROM public.pos_authorized_users p WHERE p.user_id=(SELECT auth.uid()) AND p.active IS TRUE AND p.role='admin')));
CREATE POLICY pos_admin_mfa_gate ON public.layaways AS RESTRICTIVE FOR ALL TO authenticated
USING ((coalesce((SELECT auth.jwt()->>'aal'),'')='aal2' OR NOT EXISTS (SELECT 1 FROM public.pos_authorized_users p WHERE p.user_id=(SELECT auth.uid()) AND p.active IS TRUE AND p.role='admin'))) WITH CHECK ((coalesce((SELECT auth.jwt()->>'aal'),'')='aal2' OR NOT EXISTS (SELECT 1 FROM public.pos_authorized_users p WHERE p.user_id=(SELECT auth.uid()) AND p.active IS TRUE AND p.role='admin')));
CREATE POLICY pos_admin_mfa_gate ON public.layaway_payments AS RESTRICTIVE FOR ALL TO authenticated
USING ((coalesce((SELECT auth.jwt()->>'aal'),'')='aal2' OR NOT EXISTS (SELECT 1 FROM public.pos_authorized_users p WHERE p.user_id=(SELECT auth.uid()) AND p.active IS TRUE AND p.role='admin'))) WITH CHECK ((coalesce((SELECT auth.jwt()->>'aal'),'')='aal2' OR NOT EXISTS (SELECT 1 FROM public.pos_authorized_users p WHERE p.user_id=(SELECT auth.uid()) AND p.active IS TRUE AND p.role='admin')));
CREATE POLICY pos_admin_mfa_gate ON public.atlas_product_intelligence AS RESTRICTIVE FOR ALL TO authenticated
USING ((coalesce((SELECT auth.jwt()->>'aal'),'')='aal2' OR NOT EXISTS (SELECT 1 FROM public.pos_authorized_users p WHERE p.user_id=(SELECT auth.uid()) AND p.active IS TRUE AND p.role='admin'))) WITH CHECK ((coalesce((SELECT auth.jwt()->>'aal'),'')='aal2' OR NOT EXISTS (SELECT 1 FROM public.pos_authorized_users p WHERE p.user_id=(SELECT auth.uid()) AND p.active IS TRUE AND p.role='admin')));
CREATE POLICY pos_admin_mfa_gate ON public.pos_payment_fee_settings AS RESTRICTIVE FOR ALL TO authenticated
USING ((coalesce((SELECT auth.jwt()->>'aal'),'')='aal2' OR NOT EXISTS (SELECT 1 FROM public.pos_authorized_users p WHERE p.user_id=(SELECT auth.uid()) AND p.active IS TRUE AND p.role='admin'))) WITH CHECK ((coalesce((SELECT auth.jwt()->>'aal'),'')='aal2' OR NOT EXISTS (SELECT 1 FROM public.pos_authorized_users p WHERE p.user_id=(SELECT auth.uid()) AND p.active IS TRUE AND p.role='admin')));
CREATE POLICY pos_admin_mfa_analytics_read ON public.catalog_analytics_events AS RESTRICTIVE FOR SELECT TO authenticated
USING ((coalesce((SELECT auth.jwt()->>'aal'),'')='aal2' OR NOT EXISTS (SELECT 1 FROM public.pos_authorized_users p WHERE p.user_id=(SELECT auth.uid()) AND p.active IS TRUE AND p.role='admin')));
CREATE POLICY pos_admin_mfa_image_insert ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((bucket_id IS DISTINCT FROM 'product-images' OR (coalesce((SELECT auth.jwt()->>'aal'),'')='aal2' OR NOT EXISTS (SELECT 1 FROM public.pos_authorized_users p WHERE p.user_id=(SELECT auth.uid()) AND p.active IS TRUE AND p.role='admin'))));
CREATE POLICY pos_admin_mfa_image_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated USING ((bucket_id IS DISTINCT FROM 'product-images' OR (coalesce((SELECT auth.jwt()->>'aal'),'')='aal2' OR NOT EXISTS (SELECT 1 FROM public.pos_authorized_users p WHERE p.user_id=(SELECT auth.uid()) AND p.active IS TRUE AND p.role='admin')))) WITH CHECK ((bucket_id IS DISTINCT FROM 'product-images' OR (coalesce((SELECT auth.jwt()->>'aal'),'')='aal2' OR NOT EXISTS (SELECT 1 FROM public.pos_authorized_users p WHERE p.user_id=(SELECT auth.uid()) AND p.active IS TRUE AND p.role='admin'))));
CREATE POLICY pos_admin_mfa_image_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated USING ((bucket_id IS DISTINCT FROM 'product-images' OR (coalesce((SELECT auth.jwt()->>'aal'),'')='aal2' OR NOT EXISTS (SELECT 1 FROM public.pos_authorized_users p WHERE p.user_id=(SELECT auth.uid()) AND p.active IS TRUE AND p.role='admin'))));

COMMIT;
