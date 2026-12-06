import { Pool } from "pg";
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
async function withInvoiceDb<T>(work: (db: import("pg").PoolClient)=>Promise<T>): Promise<T> {
  const db = await getPool().connect();
  try {
    await db.query("BEGIN");
    await db.query("SET LOCAL statement_timeout = '8s'");
    const identity=await db.query("SELECT current_user AS role");
    if(identity.rows[0]?.role !== "ahvw_invoice_writer") throw new Error("Incorrect invoice database role");
    const result=await work(db);
    await db.query("COMMIT");
    return result;
  } catch(e) { try { await db.query("ROLLBACK"); } catch {} throw e; }
  finally { db.release(); }
}
const readSql = 'SELECT id, status::text AS status, "invoiceId" FROM public."Job" WHERE id=$1';
export async function preflightInvoice(jobId: string): Promise<boolean> {
  return withInvoiceDb(async db => {
    // Confirm the narrow role and columns are usable before creating a MYOB invoice.
    const checks = await db.query(`SELECT has_column_privilege(current_user,'public."Job"','status','UPDATE') AS status_ok, has_column_privilege(current_user,'public."Job"','invoiceId','UPDATE') AS invoice_ok, EXISTS(SELECT 1 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE t.tgrelid='public."Job"'::regclass AND n.nspname='job_parts' AND p.proname='direct_job_guard' AND NOT t.tgisinternal AND t.tgenabled IN ('O','A')) AS guard_ok`);
    if (!checks.rows[0]?.status_ok || !checks.rows[0]?.invoice_ok || !checks.rows[0]?.guard_ok) throw new Error("Invoice guard or grants not ready");
    return isEligible((await db.query<InvoiceJob>(readSql,[jobId])).rows[0]);
  });
}
export async function completeInvoice(jobId: string, invoice: string): Promise<boolean> {
  if (!validInvoiceNumber(invoice)) return false;
  return withInvoiceDb(async db=>{
    const result=await db.query<InvoiceJob>(`UPDATE public."Job" SET status='INVOICED', "invoiceId"=$2 WHERE id=$1 AND status::text IN ('COMPLETED','CASH') AND NULLIF(btrim("invoiceId"),'') IS NULL RETURNING id,status::text AS status,"invoiceId"`,[jobId,invoice]);
    if (result.rowCount === 1) return isExactReceipt(result.rows[0], invoice);
    return isExactReceipt((await db.query<InvoiceJob>(readSql,[jobId])).rows[0],invoice);
  });
}

// Temporary Preview acceptance diagnostic; remove before production promotion.
export async function previewInvoiceReadiness() {
  if (process.env.VERCEL_ENV !== "preview" ||
      process.env.VERCEL_GIT_COMMIT_REF !== "feature/labour-invoice-compatibility" ||
      process.env.AHVW_MYOB_WRITE_ENABLED !== "false") throw new Error("Preview diagnostic disabled");
  const url = new URL(process.env.AHVW_INVOICE_DATABASE_URL || "");
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.search || url.hash ||
      url.hostname !== "aws-0-us-west-1.pooler.supabase.com" || url.port !== "5432" ||
      url.pathname !== "/postgres" || decodeURIComponent(url.username) !== "ahvw_invoice_writer.hrwlqkuseprjkbbgujfx" || !url.password) throw new Error("Unexpected preview database target");
  const ca = (process.env.AHVW_INVOICE_CA_PEM || "").replace(/\\n/g, "\n").trim();
  const { X509Certificate } = await import("node:crypto");
  if (!/^-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----$/.test(ca) ||
      new X509Certificate(ca).fingerprint256.replace(/:/g, "").toLowerCase() !== "807025ad50d4ed219d2c9c7d299c004f824eb00cf7f65afef607d07b72e6cafa") throw new Error("Unexpected preview CA");
  const db = await getPool().connect();
  try {
    // Verify the actual client-to-pooler TLS socket, not the pooler's backend connection.
    const socket = (db as unknown as { connection?: { stream?: import("node:tls").TLSSocket } }).connection?.stream;
    if (!socket?.encrypted || !socket.authorized) throw new Error("Client TLS not verified");
    const tls = await import("node:tls");
    if (tls.checkServerIdentity(url.hostname, socket.getPeerCertificate())) throw new Error("Pooler hostname mismatch");
    await db.query("BEGIN READ ONLY");
    await db.query("SET LOCAL statement_timeout = '8s'");
    const { rows } = await db.query(`SELECT current_user = 'ahvw_invoice_writer' AS role_ok,
      current_setting('transaction_read_only') = 'on' AS readonly_ok,
      NOT (has_any_column_privilege(current_user, 'public."Job"', 'UPDATE') OR
           has_any_column_privilege(current_user, 'public."Job"', 'INSERT') OR
           has_table_privilege(current_user, 'public."Job"', 'DELETE,TRUNCATE')) AS no_job_writes`);
    if (rows[0]?.role_ok !== true || rows[0]?.readonly_ok !== true || rows[0]?.no_job_writes !== true) throw new Error("Restricted role checks failed");
    // Read only the already-granted columns; do not return or log their values.
    const sample = await db.query('SELECT id, status::text, "invoiceId" FROM public."Job" LIMIT 1');
    if (sample.rowCount !== 1) throw new Error("Restricted sample read failed");
    return { tlsVerified: true, expectedRole: true, transactionReadOnly: true, jobWritePrivilegesAbsent: true, sampleRead: true };
  } finally {
    try { await db.query("ROLLBACK"); }
    catch { db.release(true); throw new Error("Read-only rollback failed"); }
    db.release();
  }
}
