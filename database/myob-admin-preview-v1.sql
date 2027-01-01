-- Management preview only. Never use this read in eligibility, claim or creation.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='15s';
CREATE FUNCTION ahvw_myob.management_preview_v1(p_job_id text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $preview$
 SELECT CASE
   WHEN j.status::text='INVOICED' OR nullif(btrim(j."invoiceId"),'') IS NOT NULL THEN
     jsonb_build_object('id',j.id,'status',j.status,'invoiceId',j."invoiceId",'historical',true,
       'serviceString',j."serviceString",'customerName',c.name)
   WHEN j.status::text IN ('COMPLETED','CASH') THEN ahvw_myob.invoice_review_v2(j.id)
   WHEN j.status::text IN ('IN_PROGRESS','BOOKED','CLOSED') THEN
     jsonb_build_object('id',j.id,'type',j.type,'vehicleId',j."vehicleId",'status',j.status,
       'odometer',j.odometer,'customerId',j."customerId",'dateIn',j."dateIn",'dateOut',j."dateOut",
       'inspectionComments',j."inspectionComments",'serviceString',j."serviceString",
       'vehicleRegistration',j."vehicleRegistration",'invoiceId',j."invoiceId",
       'Customer',jsonb_build_object('id',c.id,'name',c.name,'jobDueDateType',c."jobDueDateType",
         'balanceDueDate',c."balanceDueDate"),
       'Vehicle',jsonb_build_object('id',v.id,'registration',v.registration,'type',v.type,'fleetNo',v."fleetNo"),
       'JobPart',coalesce((SELECT jsonb_agg(jsonb_build_object('id',jp.id,'jobId',jp."jobId",'partId',jp."partId",
         'quantity',jp.quantity,'sellPrice',jp."sellPrice",'comments',jp.comments,
         'Part',jsonb_build_object('id',p.id,'manufacturingPartNumber',p."manufacturingPartNumber",
           'myobAccountUID',p."myobAccountUID",'invoiceDisplay',p."invoiceDisplay")) ORDER BY jp.id)
         FROM public."JobPart" jp JOIN public."Part" p ON p.id=jp."partId" WHERE jp."jobId"=j.id),'[]'::jsonb),
       'billingReview',ahvw_billing.job_review(j.id))
 END
 FROM public."Job" j JOIN public."Customer" c ON c.id=j."customerId"
 JOIN public."Vehicle" v ON v.id=j."vehicleId" WHERE j.id=p_job_id
$preview$;
REVOKE ALL ON FUNCTION ahvw_myob.management_preview_v1(text) FROM PUBLIC,anon,authenticated,authenticator,service_role;
GRANT EXECUTE ON FUNCTION ahvw_myob.management_preview_v1(text) TO ahvw_invoice_writer;
COMMIT;
