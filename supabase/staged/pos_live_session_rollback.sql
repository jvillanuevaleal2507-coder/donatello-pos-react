-- EMERGENCY ONLY. Do not apply unless the cutover must be reversed.
-- Restore exactly the previous RPC guards without touching data or sessions.
BEGIN;
SET LOCAL lock_timeout = '1500ms';
SET LOCAL statement_timeout = '20s';
DO $restore$
DECLARE r record; current_definition text; restored text;
  guard text := $guard$  IF NOT private.pos_live_session() THEN
    RAISE EXCEPTION 'Sesion POS revocada o vencida' USING ERRCODE='42501';
  END IF;
$guard$;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.donatello_checkout_once(uuid,text,jsonb,numeric,numeric,text,text,numeric,date)','b7374d8336b8846883342b15551b21c8'),
    ('public.donatello_checkout_status(uuid)','c7297ac28921e4724f356281675f595c'),
    ('public.donatello_checkout_cancel(uuid)','fc777485aa4019fa049ab33fa2af32fa'),
    ('public.donatello_layaway_payment_once(uuid,bigint,numeric)','ea1420f959d908b9e329819dff272152'),
    ('public.donatello_payment_reserve(uuid,text,bigint)','7ee07e17e234b42a439a10293167208f'),
    ('public.donatello_payment_recover()','f96fa4f94914537dea9dc780d4cc187e'),
    ('public.donatello_payment_ack(uuid)','e2c3490d626c7faae7b9aeb8ee51ff6a'),
    ('public.donatello_cancel_layaway(bigint,text)','b30046209c70692e6181c3312d96567b')
  ) AS expected(signature,digest) LOOP
    current_definition := pg_catalog.pg_get_functiondef(r.signature::regprocedure);
    restored := pg_catalog.replace(current_definition,guard,'');
    IF pg_catalog.md5(restored) IS DISTINCT FROM r.digest OR current_definition=restored THEN
      RAISE EXCEPTION 'Cannot safely restore changed RPC: %',r.signature;
    END IF;
    EXECUTE restored;
  END LOOP;
END;
$restore$;
CREATE OR REPLACE FUNCTION atlas_capture_private.allowed()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $function$
  select auth.uid() is not null
    and exists (select 1 from atlas_capture_private.members m where m.user_id=auth.uid() and m.active)
    and not exists (select 1 from public.pos_authorized_users p where p.user_id=auth.uid() and p.active);
$function$;
DROP POLICY pos_live_session_gate ON public.products;
DROP POLICY pos_live_session_gate ON public.sales;
DROP POLICY pos_live_session_gate ON public.sale_items;
DROP POLICY pos_live_session_gate ON public.layaways;
DROP POLICY pos_live_session_gate ON public.layaway_payments;
DROP POLICY pos_live_session_gate ON public.atlas_product_intelligence;
DROP POLICY pos_live_session_gate ON public.pos_payment_fee_settings;
DROP POLICY pos_live_session_gate ON public.pos_authorized_users;
DROP POLICY pos_live_session_analytics ON public.catalog_analytics_events;
DROP POLICY pos_live_session_image_insert ON storage.objects;
DROP POLICY pos_live_session_image_update ON storage.objects;
DROP POLICY pos_live_session_image_delete ON storage.objects;
DROP FUNCTION private.pos_live_session();
COMMIT;
