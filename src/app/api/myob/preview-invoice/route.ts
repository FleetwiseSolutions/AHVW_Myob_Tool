import {applyQuote} from "@/lib/workshopQuote";
import {quoteHistory} from "@/lib/ahvwInvoiceDb";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { ADMIN_COOKIE, rejected, sameOrigin, verifiedAdmin } from "@/lib/ahvwAdmin";
import { getInvoiceAttempt, getInvoiceJob } from "@/lib/ahvwInvoiceDb";
import { validJobId } from "@/lib/ahvwInvoicePolicy";
import { invoiceClient, prepareInvoice, reviewToken } from "@/lib/myobInvoice";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return rejected(403, "Request origin rejected");
  if (!(await verifiedAdmin())) return rejected(401, "Administrator login required");
  try {
    const {jobId, invoiceComment} = await request.json();
    if (!validJobId(jobId) || typeof invoiceComment !== "string" || invoiceComment.length > 4000) {
      return rejected(400, "Invalid invoice review request");
    }
    const attempt = await getInvoiceAttempt(jobId);
    if (attempt) {
      return NextResponse.json({error: "An invoice request already exists for this job.",
        invoiceNumber: attempt.number, reviewRequired: true}, {status: 409});
    }
    const job = await getInvoiceJob(jobId);
    if (!job) return rejected(409, "Job is no longer eligible for invoicing");
    const jar = await cookies();
    const token = jar.get("myob_access_token")?.value;
    const adminToken = jar.get(ADMIN_COOKIE)?.value;
    if (!token || !adminToken) return rejected(401, "Connect to MYOB to review invoice mappings");
    const prepared = await prepareInvoice(job, invoiceComment, invoiceClient(token));
    const [quote] = await quoteHistory(jobId);
    if(!applyQuote(prepared,quote)) return rejected(409,"Review the latest quote and customer PO in Management before invoicing.");
    const {billing, lines, customerLines, ...summary} = prepared.review;
    return NextResponse.json({
      ...summary,
      token: reviewToken(adminToken, job, prepared),
      jobId,
      invoiceComment,
      customer: billing.customerName,
      date: billing.jobDate,
      purchaseOrder: prepared.payload.CustomerPurchaseOrderNumber,
      notes: prepared.payload.Lines.filter(line => line.Type === "Header").map(line => line.Description),
      lines: lines.map(({item,...line}) => ({...line, itemNumber: prepared.items.get(item)})),
      customerLines: customerLines.map(({id, description, quantity, price, subtotal, fitting}) =>
        ({id, description, quantity, price, subtotal, fitting})),
    }, {headers: {"Cache-Control": "no-store"}});
  } catch (error) {
    const text = error instanceof Error ? error.message : "";
    return rejected(422, /^(Record time or set|Review the saved hourly rate|MYOB|The job|The MYOB|Review every|Check |Add invoice|Job billing|Select a mapped|This job|A mapped)/.test(text)
      ? text : "Invoice review unavailable. Refresh and try again.");
  }
}
