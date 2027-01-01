-- STAGED emergency rollback. Restore only definitions carrying our exact
-- MFA guard; abort on any subsequent drift. Coordinate all app/server flags.
BEGIN;
DO $mfa$
DECLARE r record; definition text; original text;
  gate text := $guard$  IF coalesce((SELECT auth.jwt()->>'aal'),'') <> 'aal2' THEN
    RAISE EXCEPTION 'Segundo factor POS requerido' USING ERRCODE='42501';
  END IF;
$guard$;
BEGIN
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
    original := pg_catalog.replace(definition,gate,'');
    IF pg_catalog.strpos(definition,gate)=0 OR pg_catalog.md5(original) IS DISTINCT FROM r.digest
    THEN RAISE EXCEPTION 'Definition drift: %',r.signature; END IF;
    EXECUTE original;
  END LOOP;
END;
$mfa$;

DROP POLICY pos_admin_mfa_gate ON public.products;
DROP POLICY pos_admin_mfa_gate ON public.sales;
DROP POLICY pos_admin_mfa_gate ON public.sale_items;
DROP POLICY pos_admin_mfa_gate ON public.layaways;
DROP POLICY pos_admin_mfa_gate ON public.layaway_payments;
DROP POLICY pos_admin_mfa_gate ON public.atlas_product_intelligence;
DROP POLICY pos_admin_mfa_gate ON public.pos_payment_fee_settings;
DROP POLICY pos_admin_mfa_analytics_read ON public.catalog_analytics_events;
DROP POLICY pos_admin_mfa_image_insert ON storage.objects;
DROP POLICY pos_admin_mfa_image_update ON storage.objects;
DROP POLICY pos_admin_mfa_image_delete ON storage.objects;
COMMIT;
