BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL search_path=pg_catalog,pg_temp;
CREATE TABLE ahvw_billing.workshop_quote (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 job_id text NOT NULL REFERENCES public."Job"(id), version int NOT NULL,
 document jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 po text, delivery text, recipient text, UNIQUE(job_id,version)
);
ALTER TABLE ahvw_billing.workshop_quote ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ahvw_billing.workshop_quote FROM PUBLIC,anon,authenticated,service_role,authenticator,ahvw_invoice_writer;

CREATE FUNCTION ahvw_myob.quotes_v1(j text, op text, args jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $q$
DECLARE
 rec ahvw_billing.workshop_quote%rowtype; actor_id uuid; before_data jsonb;
BEGIN
 IF op='read' THEN
   RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id::text,'version',version,'document',document,
    'date',to_char(created_at AT TIME ZONE 'Australia/Melbourne','DD/MM/YYYY'),'po',po,
    'delivery',delivery,'recipient',recipient) ORDER BY version DESC),'[]') FROM ahvw_billing.workshop_quote WHERE job_id=j);
 END IF;
 IF op IS NULL OR op NOT IN ('save','po','reserve','accepted','uncertain','claim') THEN RAISE EXCEPTION 'invalid operation'; END IF;
 PERFORM 1 FROM public."Job" WHERE id=j FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown job'; END IF;
 SELECT * INTO rec FROM ahvw_billing.workshop_quote WHERE job_id=j ORDER BY version DESC LIMIT 1 FOR UPDATE;
 IF rec.id::text IS DISTINCT FROM (args->>'id') THEN RAISE EXCEPTION 'stale quote'; END IF;
 IF op='claim' THEN
   IF rec.id IS NOT NULL AND (rec.po IS DISTINCT FROM (args->>'po') OR rec.delivery='sending') THEN RAISE EXCEPTION 'check PO'; END IF;
   RETURN 'true';
 END IF;
 SELECT admin_uid INTO STRICT actor_id FROM job_parts.management_labour_release_v1 WHERE singleton;
 before_data := to_jsonb(rec)-'document';
 IF op IN ('accepted','uncertain') THEN
   IF rec.delivery IS DISTINCT FROM 'sending' THEN RAISE EXCEPTION 'no reservation'; END IF;
   UPDATE ahvw_billing.workshop_quote SET delivery=op WHERE id=rec.id RETURNING * INTO STRICT rec;
 ELSE
   IF NOT EXISTS (SELECT FROM public."Job" WHERE id=j AND status::text IN ('IN_PROGRESS','COMPLETED','CASH') AND nullif(btrim("invoiceId"),'') IS NULL)
     OR EXISTS (SELECT FROM ahvw_billing.invoice_attempt WHERE job_id=j)
     OR rec.delivery='sending' OR rec.po IS DISTINCT FROM (args->>'previous')
     OR rec.delivery IS DISTINCT FROM (args->>'delivery')
     OR args->'snapshot' IS NULL OR ahvw_myob.management_preview_v1(j) IS DISTINCT FROM (args->'snapshot')
   THEN RAISE EXCEPTION 'job or quote changed'; END IF;
   IF op='save' THEN
     IF jsonb_typeof(args->'document') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid quote'; END IF;
     INSERT INTO ahvw_billing.workshop_quote(job_id,version,document) VALUES(j,coalesce(rec.version,0)+1,args->'document') RETURNING * INTO STRICT rec;
   ELSIF op='po' THEN
     IF (args->>'po') IS NOT NULL AND (args->>'po') !~ '^[[:print:]]{1,255}$' THEN RAISE EXCEPTION 'invalid PO'; END IF;
     UPDATE ahvw_billing.workshop_quote SET po=args->>'po' WHERE id=rec.id RETURNING * INTO STRICT rec;
   ELSE
     IF rec.delivery IS NOT NULL OR rec.po IS NOT NULL OR nullif(args->>'recipient','') IS NULL THEN RAISE EXCEPTION 'already requested'; END IF;
     UPDATE ahvw_billing.workshop_quote SET delivery='sending',recipient=args->>'recipient' WHERE id=rec.id RETURNING * INTO STRICT rec;
   END IF;
 END IF;
 INSERT INTO ahvw_billing.audit(actor,scope,record_id,old_value,new_value,reason)
 VALUES(actor_id,'workshop_quote',j,before_data,to_jsonb(rec)-'document','Quote '||op);
 RETURN to_jsonb(rec.id::text);
END $q$;
REVOKE ALL ON FUNCTION ahvw_myob.quotes_v1(text,text,jsonb) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION ahvw_myob.quotes_v1(text,text,jsonb) TO ahvw_invoice_writer;
COMMIT;