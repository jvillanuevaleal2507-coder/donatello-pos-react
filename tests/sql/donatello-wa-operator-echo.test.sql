BEGIN;
DO $test$
DECLARE w text; ph text; a text:='00000000'; b text:='00000001'; prefix text:='wamid.atlas_qatest_'||md5(random()::text); t timestamptz:=date_trunc('second',now())-interval '20 seconds';
BEGIN
SELECT waba_id,phone_number_id INTO w,ph FROM donatello_internal.wa_connection WHERE id=1;
IF w IS NULL OR ph IS NULL OR EXISTS(SELECT 1 FROM donatello_internal.wa_contacts WHERE phone IN(a,b)) THEN RAISE EXCEPTION 'unsafe test prerequisites'; END IF;
IF has_function_privilege('anon','public.donatello_wa_operator_echo(text,text,text,text,timestamptz,boolean)','EXECUTE') OR has_function_privilege('authenticated','public.donatello_wa_operator_echo(text,text,text,text,timestamptz,boolean)','EXECUTE') OR NOT has_function_privilege('service_role','public.donatello_wa_operator_echo(text,text,text,text,timestamptz,boolean)','EXECUTE') THEN RAISE EXCEPTION 'unexpected grants'; END IF;
IF public.donatello_wa_operator_echo(prefix||'a',ph,w,a,t,false)<>'paused' THEN RAISE EXCEPTION 'pause failed'; END IF;
IF public.donatello_wa_operator_echo(prefix||'b',ph,w,b,t,false)<>'paused' THEN RAISE EXCEPTION 'pause b failed'; END IF;
IF public.donatello_wa_operator_echo(prefix||'c',ph,w,a,t+interval '1 second',true)<>'resumed' THEN RAISE EXCEPTION 'resume failed'; END IF;
IF (SELECT human_takeover FROM donatello_internal.wa_contacts WHERE phone=a) OR NOT (SELECT human_takeover FROM donatello_internal.wa_contacts WHERE phone=b) THEN RAISE EXCEPTION 'contact isolation failed'; END IF;
IF public.donatello_wa_operator_echo(prefix||'a',ph,w,a,t,false)<>'duplicate' THEN RAISE EXCEPTION 'duplicate failed'; END IF;
IF public.donatello_wa_operator_echo(prefix||'d',ph,w,a,t-interval '1 second',false)<>'older_event' THEN RAISE EXCEPTION 'out-of-order failed'; END IF;
IF public.donatello_wa_operator_echo(prefix||'e',ph,w,a,t+interval '2 seconds',false)<>'paused' THEN RAISE EXCEPTION 'new manual echo failed'; END IF;
IF public.donatello_wa_operator_echo(prefix||'f',ph,w,a,t+interval '1 second',true)<>'older_event' THEN RAISE EXCEPTION 'old resume failed'; END IF;
IF NOT (SELECT human_takeover FROM donatello_internal.wa_contacts WHERE phone=a) THEN RAISE EXCEPTION 'new human turn not preserved'; END IF;
IF public.donatello_wa_operator_echo(prefix||'g',ph,w,a,now()-interval '6 minutes',true)<>'invalid_or_stale' THEN RAISE EXCEPTION 'stale resume failed'; END IF;
IF public.donatello_wa_operator_echo(prefix||'h',ph,'0000000',a,t,true)<>'wrong_connection' THEN RAISE EXCEPTION 'connection check failed'; END IF;
END $test$;
SELECT 'PASS: pause, resume, isolated contact, duplicate, late echo, stale command, wrong WABA, grants' as result;
ROLLBACK;