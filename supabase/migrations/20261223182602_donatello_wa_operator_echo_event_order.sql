CREATE OR REPLACE FUNCTION public.donatello_wa_operator_echo(
 p_message_id text, p_phone_id text, p_waba text, p_from text,
 p_sent_at timestamptz, p_resume boolean
) RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $$
DECLARE n integer;
BEGIN
 IF p_message_id IS NULL OR p_message_id NOT LIKE 'wamid.%' OR length(p_message_id) NOT BETWEEN 16 AND 256
    OR p_from IS NULL OR p_from !~ '^[0-9]{8,16}$'
    OR p_sent_at IS NULL OR p_resume IS NULL OR p_sent_at > now()+interval '1 minute'
    OR p_sent_at < now()-interval '24 hours'
    OR (p_resume AND p_sent_at < now()-interval '5 minutes')
 THEN RETURN 'invalid_or_stale'; END IF;
 IF NOT EXISTS(SELECT 1 FROM donatello_internal.wa_connection
   WHERE id=1 AND phone_number_id=p_phone_id AND waba_id=p_waba)
 THEN RETURN 'wrong_connection'; END IF;

 -- Lock the contact before reconciling duplicate or out-of-order echoes.
 INSERT INTO donatello_internal.wa_contacts(phone,last_inbound_at,updated_at)
 VALUES(p_from,now(),now()) ON CONFLICT(phone) DO NOTHING;
 PERFORM 1 FROM donatello_internal.wa_contacts WHERE phone=p_from FOR UPDATE;
 INSERT INTO donatello_internal.wa_receipts(provider_message_id,phone_number_id,from_phone,status,finished_at)
 VALUES(p_message_id,p_phone_id,p_from,'manual',now()) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n=0 THEN RETURN 'duplicate'; END IF;
 -- Provider's event time (not webhook processing time) prevents delayed echoes from undoing a later command.
 UPDATE donatello_internal.wa_contacts
 SET human_takeover=NOT p_resume,last_human_at=p_sent_at,updated_at=now(),
     bot_topic=NULL,bot_topic_at=NULL
 WHERE phone=p_from AND (last_human_at IS NULL OR p_sent_at>=date_trunc('second',last_human_at));
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n=0 THEN RETURN 'older_event'; END IF;
 RETURN CASE WHEN p_resume THEN 'resumed' ELSE 'paused' END;
END;
$$;
REVOKE ALL ON FUNCTION public.donatello_wa_operator_echo(text,text,text,text,timestamptz,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.donatello_wa_operator_echo(text,text,text,text,timestamptz,boolean) TO service_role;