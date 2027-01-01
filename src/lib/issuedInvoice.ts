import {createHmac} from "node:crypto";
import type {HistoricalJob} from "./ahvwInvoiceDb";
import type {invoiceClient, MyobReceipt} from "./myobInvoice";

type Client = ReturnType<typeof invoiceClient>;
type Original = MyobReceipt & {
  Date?: string; Customer?: {UID?: string; Name?: string}; Subtotal?: number;
  TotalTax?: number; TotalAmount?: number; Comment?: string; Status?: string;
  BalanceDueAmount?: number; RowVersion?: string;
};
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const norm = (value?: string) => value?.trim().toLowerCase();
function cents(value: unknown) {
  if (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value)) value = Number(value);
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value * 100) : null;
}
export function payment(total: unknown, balance: unknown, status?: string) {
  const amount = cents(total), due = cents(balance);
  const credit = status === "Credit" || (amount !== null && amount < 0) || (due !== null && due < 0);
  const applied = amount === null || due === null || credit || due > amount ? null : (amount - due) / 100;
  return {balance:due === null ? null : due / 100, applied,
    label:credit ? "Credit" : applied === null ? "Check MYOB" : due === 0 ? "Settled" :
      applied > 0 ? "Part paid" : "Unpaid"};
}

export async function issuedInvoice(job: HistoricalJob, client: Client) {
  const number = job.invoiceId?.trim();
  if (!number || !/^[A-Za-z0-9._-]{1,64}$/.test(number) || !job.customerName?.trim()) return null;
  const results = await client.list<Original>("Sale/Invoice/Item", {$filter:"Number eq '" + number + "'"});
  const found = results.filter(item => item.Number === number);
  const uid = found[0]?.UID;
  if (found.length !== 1 || !uid || !uuid.test(uid)) return null;
  const receipt = await client.get<Original>("Sale/Invoice/Item/" + uid);
  if (receipt.Number !== number || norm(receipt.UID) !== norm(uid) ||
      norm(receipt.Customer?.Name) !== norm(job.customerName) ||
      !Array.isArray(receipt.Lines) || cents(receipt.TotalAmount) === null) return null;
  return {number, uid, receipt, lines:receipt.Lines, total:Number(receipt.TotalAmount),
    ...payment(receipt.TotalAmount, receipt.BalanceDueAmount, receipt.Status)};
}

type Invoice = NonNullable<Awaited<ReturnType<typeof issuedInvoice>>>;
export async function recipientFor(invoice: Invoice, client: Client) {
  const id = invoice.receipt.Customer?.UID;
  if (!id || !uuid.test(id)) return null;
  const card = await client.get<{UID?:string;IsActive?:boolean;Addresses?:{Email?:string;Location?:number}[]}>("Contact/Customer/" + id);
  if (norm(card.UID) !== norm(id) || card.IsActive === false) return null;
  const address = card.Addresses?.find(a => a.Location === 1) ?? card.Addresses?.[0];
  const email = address?.Email?.trim();
  return email && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email) ? email : null;
}

export function approvalFor(secret: string, jobId: string, invoice: Invoice, email: string, expires: number) {
  return createHmac("sha256",secret).update(JSON.stringify(["issued-email",jobId,invoice.uid,
    invoice.number,invoice.receipt.RowVersion,invoice.receipt.Customer?.UID,invoice.total,
    invoice.balance,invoice.receipt.Date,email,expires])).digest("hex");
}
