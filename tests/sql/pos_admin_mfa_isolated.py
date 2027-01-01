"""Exercise the staged AAL2 guard in disposable PostgreSQL, NOT a live Supabase.
Uses synthetic functions with the same signatures, and replaces only the
drift-check hashes in scratch SQL. Existing financial regressions run separately.
"""
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
STAGED = ROOT / "supabase/staged"
ARGS = ["psql", "-X", "-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"]
CUT = (STAGED / "pos_admin_mfa_cutover.sql").read_text()
ROLL = (STAGED / "pos_admin_mfa_rollback.sql").read_text()
SIGNATURES = re.findall(r"\('(public\.donatello_[^']+)','([0-9a-f]{32})'\)", CUT)
assert len(SIGNATURES) == 8

def query(sql, expect_ok=True, quiet=False):
    result = subprocess.run(ARGS + (["-tA"] if quiet else []), input=sql, text=True, capture_output=True)
    if (result.returncode == 0) != expect_ok:
        raise RuntimeError(result.stdout + result.stderr)
    return result.stdout.strip()

assert os.environ.get("DONATELLO_ISOLATED_POSTGRES") == "yes", "Refusing to run without explicit isolated fixture flag"
query("""
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;
CREATE SCHEMA auth; CREATE SCHEMA storage;
GRANT USAGE ON SCHEMA auth,storage TO anon,authenticated;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE
AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
AS $$ SELECT (auth.jwt()->>'sub')::uuid $$;
CREATE TABLE auth.mfa_factors(user_id uuid NOT NULL,factor_type text NOT NULL,status text NOT NULL);
CREATE TABLE public.pos_authorized_users(user_id uuid PRIMARY KEY,role text NOT NULL,active boolean NOT NULL);
ALTER TABLE public.pos_authorized_users ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.pos_authorized_users TO authenticated;
CREATE POLICY own ON public.pos_authorized_users TO authenticated USING(user_id=auth.uid());
INSERT INTO public.pos_authorized_users VALUES
 ('10000000-0000-0000-0000-000000000001','admin',true),
 ('10000000-0000-0000-0000-000000000002','operador',true);
""")
for table in ["products","sales","sale_items","layaways","layaway_payments","atlas_product_intelligence","pos_payment_fee_settings","catalog_analytics_events"]:
    query(f"""
    CREATE TABLE public.{table}(id int PRIMARY KEY, test_value text);
    INSERT INTO public.{table} VALUES(1,'synthetic');
    ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY;
    GRANT SELECT,INSERT,UPDATE,DELETE ON public.{table} TO authenticated;
    CREATE POLICY before_mfa ON public.{table} TO authenticated USING(true) WITH CHECK(true);
    """)
query("""
GRANT SELECT ON public.products TO anon;
CREATE POLICY public_catalog ON public.products TO anon USING(true);
CREATE TABLE storage.objects(bucket_id text,name text);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE,DELETE ON storage.objects TO authenticated;
CREATE POLICY before_mfa ON storage.objects TO authenticated USING(true) WITH CHECK(true);
""")
for signature, original_hash in SIGNATURES:
    query(f"""CREATE FUNCTION {signature} RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $body$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.pos_authorized_users WHERE user_id=auth.uid() AND role='admin' AND active)
  THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
  RETURN '{{"synthetic":true}}'::jsonb;
END;
$body$;
REVOKE ALL ON FUNCTION {signature} FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION {signature} TO authenticated;""")
    actual = query(f"SELECT md5(pg_get_functiondef('{signature}'::regprocedure));", quiet=True)
    assert re.fullmatch("[0-9a-f]{32}",actual)
    CUT=CUT.replace(original_hash,actual)
    ROLL=ROLL.replace(original_hash,actual)

# Refuses cutover before an admin is enrolled.
query(CUT, expect_ok=False)
query("INSERT INTO auth.mfa_factors VALUES('10000000-0000-0000-0000-000000000001','totp','verified');")
query(CUT)
admin="10000000-0000-0000-0000-000000000001"
operator="10000000-0000-0000-0000-000000000002"
def claims(user,aal):
    token=json.dumps({"sub":user,"aal":aal})
    return f"SET ROLE authenticated; SELECT set_config('request.jwt.claims','{token}',false);"

query(claims(admin,"aal1")+"""
DO $$ BEGIN
 IF (SELECT count(*) FROM public.products) <> 0 OR (SELECT count(*) FROM public.sales) <> 0
 OR (SELECT count(*) FROM public.catalog_analytics_events) <> 0 THEN RAISE EXCEPTION 'AAL1 reads'; END IF;
 IF (SELECT count(*) FROM public.pos_authorized_users) <> 1 THEN RAISE EXCEPTION 'Cannot check membership for enrollment'; END IF;
 BEGIN PERFORM public.donatello_payment_recover(); RAISE EXCEPTION 'AAL1 RPC accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO storage.objects VALUES('product-images','test'); RAISE EXCEPTION 'AAL1 upload accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;""")
query(claims(admin,"aal2")+"""
DO $$ BEGIN
 IF (SELECT count(*) FROM public.products) <> 1 THEN RAISE EXCEPTION 'AAL2 reads denied'; END IF;
 IF public.donatello_payment_recover() IS DISTINCT FROM '{"synthetic":true}'::jsonb THEN RAISE EXCEPTION 'AAL2 RPC denied'; END IF;
 INSERT INTO storage.objects VALUES('product-images','test');
END $$;""")
query(claims(operator,"aal1")+"""
DO $$ BEGIN
 IF (SELECT count(*) FROM public.products) <> 1 THEN RAISE EXCEPTION 'Changed existing operator permissions'; END IF;
 BEGIN PERFORM public.donatello_payment_recover(); RAISE EXCEPTION 'Operator RPC accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;""")
query("""SET ROLE anon; DO $$ BEGIN IF (SELECT count(*) FROM public.products)<>1 THEN RAISE EXCEPTION 'Public catalog denied'; END IF; END $$;""")
query(ROLL)
query(claims(admin,"aal1")+"""
DO $$ BEGIN
 IF (SELECT count(*) FROM public.products)<>1 OR public.donatello_payment_recover() IS DISTINCT FROM '{"synthetic":true}'::jsonb
 THEN RAISE EXCEPTION 'Rollback failed'; END IF;
END $$;""")
print("MFA cutover, restrictive RLS, RPC and rollback tested in synthetic PostgreSQL")
