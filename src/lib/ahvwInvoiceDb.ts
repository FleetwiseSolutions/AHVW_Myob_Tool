import { Pool } from "pg";
import type { Job } from "./features/jobs/jobsSlice";
import { isEligible, isExactReceipt, validInvoiceNumber, type InvoiceJob } from "./ahvwInvoicePolicy";
let pool: Pool | undefined;
function getPool() {
  if (!pool) {
    const url = process.env.AHVW_INVOICE_DATABASE_URL;
    if (!url) throw new Error("Restricted invoice connection missing");
    const parsed = new URL(url);
    // Keep TLS certificate verification under our control, not URL options.
    if (!["postgres:", "postgresql:"].includes(parsed.protocol) || parsed.search) throw new Error("Invoice database URL must be PostgreSQL with no query parameters");
    pool = new Pool({ connectionString: url, ssl: { rejectUnauthorized: true, ...(process.env.AHVW_INVOICE_CA_PEM ? { ca: process.env.AHVW_INVOICE_CA_PEM.replace(/\\n/g,"\n") } : {}) }, max: 2, connectionTimeoutMillis: 8000, idleTimeoutMillis: 10000 });
  }
  return pool;
}
async function withInvoiceDb<T>(work: (db: import("pg").PoolClient)=>Promise<T>, readOnly = false): Promise<T> {
  const db = await getPool().connect();
  try {
    await db.query(readOnly ? "BEGIN READ ONLY" : "BEGIN");
    await db.query("SET LOCAL statement_timeout = '8s'");
    const identity=await db.query("SELECT current_user AS role");
    if(identity.rows[0]?.role !== "ahvw_invoice_writer") throw new Error("Incorrect invoice database role");
    const result=await work(db);
    await db.query("COMMIT");
    return result;
  } catch(e) { try { await db.query("ROLLBACK"); } catch {} throw e; }
  finally { db.release(); }
}
export async function listInvoiceJobs(): Promise<Job[]> {
  return withInvoiceDb(async db => {
    const result = await db.query<{job: Job}>(
      'SELECT job FROM ahvw_myob.invoice_job_v1 ORDER BY date_out, job_id'
    );
    return result.rows.map(row => row.job);
  }, true);
}
export async function getInvoiceJob(jobId: string): Promise<Job | undefined> {
  return withInvoiceDb(async db => {
    const result = await db.query<{job: Job}>(
      'SELECT job FROM ahvw_myob.invoice_job_v1 WHERE job_id=$1', [jobId]
    );
    return result.rows[0]?.job;
  }, true);
}
const readSql = 'SELECT id, status::text AS status, "invoiceId" FROM public."Job" WHERE id=$1';
export async function preflightInvoice(jobId: string): Promise<boolean> {
  return withInvoiceDb(async db => {
    // Confirm the narrow role and columns are usable before creating a MYOB invoice.
    const checks = await db.query(`SELECT has_column_privilege(current_user,'public."Job"','status','UPDATE') AS status_ok, has_column_privilege(current_user,'public."Job"','invoiceId','UPDATE') AS invoice_ok, EXISTS(SELECT 1 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE t.tgrelid='public."Job"'::regclass AND n.nspname='job_parts' AND p.proname='direct_job_guard' AND NOT t.tgisinternal AND t.tgenabled IN ('O','A')) AS guard_ok, EXISTS(SELECT 1 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE t.tgrelid='public."Job"'::regclass AND t.tgname='zzy_ahvw_invoice_writer_guard' AND n.nspname='ahvw_myob' AND p.proname='invoice_writer_guard_v1' AND NOT t.tgisinternal AND t.tgenabled IN ('O','A')) AS narrow_guard_ok`);
    if (!checks.rows[0]?.status_ok || !checks.rows[0]?.invoice_ok || !checks.rows[0]?.guard_ok || !checks.rows[0]?.narrow_guard_ok) throw new Error("Invoice guard or grants not ready");
    return isEligible((await db.query<InvoiceJob>(readSql,[jobId])).rows[0]);
  }, true);
}
export async function completeInvoice(jobId: string, invoice: string): Promise<boolean> {
  if (!validInvoiceNumber(invoice)) return false;
  return withInvoiceDb(async db=>{
    const result=await db.query<InvoiceJob>(`UPDATE public."Job" SET status='INVOICED', "invoiceId"=$2 WHERE id=$1 AND status::text IN ('COMPLETED','CASH') AND NULLIF(btrim("invoiceId"),'') IS NULL RETURNING id,status::text AS status,"invoiceId"`,[jobId,invoice]);
    if (result.rowCount === 1) return isExactReceipt(result.rows[0], invoice);
    return isExactReceipt((await db.query<InvoiceJob>(readSql,[jobId])).rows[0],invoice);
  });
}
