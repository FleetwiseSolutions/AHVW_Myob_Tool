BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL search_path=pg_catalog,pg_temp;

-- Keep the writer's direct permissions and the standalone tool unchanged.
CREATE FUNCTION ahvw_myob.claim_active_v3(p_job_id text,p_review jsonb,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
DECLARE
  prior public."Job"%ROWTYPE;
  current_review jsonb;
  result jsonb;
  actor_id uuid;
  existing text;
BEGIN
  SELECT * INTO prior FROM public."Job" WHERE id=p_job_id FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"state":"stale"}'; END IF;
  SELECT number INTO existing FROM ahvw_billing.invoice_attempt WHERE job_id=p_job_id;
  IF FOUND THEN RETURN jsonb_build_object('state','pending','number',existing); END IF;
  IF prior.status::text IS DISTINCT FROM 'IN_PROGRESS' OR prior."dateOut" IS NULL
     OR nullif(btrim(prior."invoiceId"),'') IS NOT NULL OR p_review IS NULL
     OR p_payload->>'Number' IS NULL OR jsonb_typeof(p_payload->'Lines') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_payload->'Lines')=0
     OR ahvw_myob.management_preview_v1(p_job_id) IS DISTINCT FROM p_review THEN
    RETURN '{"state":"stale"}';
  END IF;
  SELECT admin_uid INTO STRICT actor_id FROM job_parts.management_labour_release_v1 WHERE singleton;
  -- A rejected reservation rolls back the completion as well.
  BEGIN
    UPDATE public."Job" SET status='COMPLETED' WHERE id=p_job_id;
    current_review := ahvw_myob.invoice_review_v2(p_job_id);
    IF current_review->>'status' IS DISTINCT FROM 'COMPLETED'
       OR (current_review-ARRAY['status','invoiceComments','serviceComments']) IS DISTINCT FROM (p_review-'status') THEN
      RAISE SQLSTATE 'P3001';
    END IF;
    result := ahvw_myob.claim_invoice_v2(p_job_id,current_review,p_payload);
    IF result->>'state' IS DISTINCT FROM 'claimed' THEN RAISE SQLSTATE 'P3001'; END IF;
    INSERT INTO ahvw_billing.audit(actor,scope,record_id,old_value,new_value,reason)
    VALUES(actor_id,'invoice_completion',p_job_id,jsonb_build_object('status',prior.status),
      jsonb_build_object('status','COMPLETED','number',result->>'number'),'Admin confirmed Complete Job & Create MYOB Invoice');
  EXCEPTION WHEN SQLSTATE 'P3001' THEN
    RETURN coalesce(result,'{"state":"stale"}'::jsonb);
  END;
  RETURN result;
END $body$;
REVOKE ALL ON FUNCTION ahvw_myob.claim_active_v3(text,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role,authenticator;
GRANT EXECUTE ON FUNCTION ahvw_myob.claim_active_v3(text,jsonb,jsonb) TO ahvw_invoice_writer;
COMMIT;