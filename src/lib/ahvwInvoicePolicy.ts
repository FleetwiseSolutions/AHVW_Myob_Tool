export type InvoiceJob = { id: string; status: string; invoiceId: string | null };
export function writesEnabled(value: string | undefined): boolean { return value === "true"; }
export function isEligible(job: InvoiceJob | undefined): boolean {
  return !!job && (job.status === "COMPLETED" || job.status === "CASH") && (!job.invoiceId || !job.invoiceId.trim());
}
export function isExactReceipt(job: InvoiceJob | undefined, invoice: string): boolean {
  return !!job && job.status === "INVOICED" && job.invoiceId === invoice;
}
export function validJobId(id: unknown): id is string { return typeof id === "string" && id.length > 0 && id.length <= 128 && id === id.trim(); }
export function validInvoiceNumber(n: unknown): n is string { return typeof n === "string" && /^A[0-9]{12}$/.test(n); }
