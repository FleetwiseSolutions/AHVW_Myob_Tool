import {applyQuote} from "@/lib/workshopQuote";
import {quoteHistory} from "@/lib/ahvwInvoiceDb";
import { canSubmit, managementToken } from "@/lib/managementInvoice";
import { managementPreviewJob } from "@/lib/ahvwInvoiceDb";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { ADMIN_COOKIE, rejected, sameOrigin, verifiedAdmin } from "@/lib/ahvwAdmin";
import { claimInvoice, completeInvoice, getInvoiceAttempt, getInvoiceJob, preflightInvoice } from "@/lib/ahvwInvoiceDb";
import { validJobId, writesEnabled } from "@/lib/ahvwInvoicePolicy";
import { invoiceClient, matchesInvoiceReceipt, matchesToken, prepareInvoice, reviewToken, type MyobReceipt } from "@/lib/myobInvoice";
import { fetchInvoicePdf, sendInvoicePdfEmail } from "@/lib/invoiceEmail";

export const runtime = "nodejs";

const pending = (invoiceNumber?: string, status = 409) => NextResponse.json({
  error: "This job has an invoice request pending verification. Use Recover invoice to check MYOB.",
  invoiceNumber, reviewRequired: true,
}, {status, headers: {"Cache-Control": "no-store"}});

export async function POST(request: Request) {
  if (!sameOrigin(request)) return rejected(403, "Request origin rejected");
  if (!(await verifiedAdmin())) return rejected(401, "Administrator login required");
  if (!writesEnabled(process.env.AHVW_MYOB_WRITE_ENABLED)) return rejected(503, "Invoice creation disabled in this environment");

  let attempted: string | undefined;
  try {
    const {jobId, token, invoiceComment, sendEmail, sendPdfEmail, recover, management, expires, confirmStatus} = await request.json();
    if (!validJobId(jobId)) return rejected(400, "Invalid Job identity");
    const jar = await cookies();
    const adminToken = jar.get(ADMIN_COOKIE)?.value;
    const accessToken = jar.get("myob_access_token")?.value;
    if (!adminToken || !accessToken) return rejected(401, "Connect to MYOB first");
    const client = invoiceClient(accessToken);
    const existing = await getInvoiceAttempt(jobId);
    if (existing) {
      attempted = existing.number;
      if (recover !== true) return pending(existing.number);
      if (!existing.completed) {
        const matches = await client.list<MyobReceipt>("Sale/Invoice/Item", {$filter: "Number eq '" + existing.number + "'"});
        const receipts = matches.filter(receipt => receipt.Number === existing.number);
        const uid = receipts.length === 1 ? receipts[0].UID : undefined;
        if (!uid || !/^[0-9a-f-]+$/i.test(uid)) return pending(existing.number);
        const confirmed = await client.get<MyobReceipt>("Sale/Invoice/Item/" + uid);
        if (!matchesInvoiceReceipt(confirmed, existing.payload) || !await completeInvoice(jobId, existing.number)) {
          return pending(existing.number);
        }
      }
      return NextResponse.json({success: true, recovered: true, jobSaved: true, invoiceNumber: existing.number});
    }
    if (recover === true) return rejected(409, "No invoice submission was recorded for this job. Open a fresh preview.");
    if (typeof token !== "string" || typeof invoiceComment !== "string" || invoiceComment.length > 4000 ||
        typeof sendEmail !== "boolean" || typeof sendPdfEmail !== "boolean" || sendPdfEmail && !sendEmail) {
      return rejected(400, "Review the invoice preview before submitting");
    }
    const workshop = management === true;
    if (workshop && (sendEmail || sendPdfEmail || !Number.isSafeInteger(expires) || expires <= Date.now())) {
      return rejected(409, "Refresh the invoice preview before confirming.");
    }
    const active = workshop && confirmStatus === "IN_PROGRESS";
    if (!await preflightInvoice(jobId, active)) return rejected(409, "Job is no longer eligible for invoicing");
    const snapshot = active ? await managementPreviewJob(jobId) : null;
    const job = active ? (snapshot && !snapshot.historical ? snapshot : null) : await getInvoiceJob(jobId);
    if (!job || (workshop && (job.status !== confirmStatus || !canSubmit(job))) || (!active && job.status === "IN_PROGRESS")) return rejected(409, "Job is no longer eligible for invoicing");
    const prepared = await prepareInvoice(job, invoiceComment, client);
    const [quote] = await quoteHistory(jobId);
    if(!applyQuote(prepared,quote)) return rejected(409,"Review the latest quote and customer PO in Management before invoicing.");
    const review = reviewToken(adminToken, job, prepared);
    if ((workshop && expires <= Date.now()) ||
        !matchesToken(workshop ? managementToken(adminToken, review, expires) : review, token)) {
      return rejected(409, "Job billing or MYOB mappings changed. Open a fresh preview.");
    }
    const number = "A" + new Date().toISOString().slice(2, 19).replace(/[-T:]/g, "");
    const payload = {...prepared.payload, Number: number};
    // A successful claim is durable before the MYOB request. An uncertain claim,
    // accounting request or receipt must always go through the recovery path.
    attempted = number;
    const claim = await claimInvoice(job, payload, quote);
    if (claim.state === "pending") return pending(claim.number);
    if (claim.state !== "claimed") {
      attempted = undefined;
      return rejected(409, claim.state === "number_unavailable"
        ? "Invoice number is in use. Open a fresh preview and retry."
        : "The job changed before submission. Open a fresh preview.");
    }
    const response = await client.post("Sale/Invoice/Item", payload);
    if (!response.ok) return pending(number, 502);
    const uid = response.headers.get("location")?.split("/").pop();
    if (!uid || !/^[0-9a-f-]+$/i.test(uid)) return pending(number, 502);
    const receipt = await client.get<MyobReceipt>("Sale/Invoice/Item/" + uid);
    if (!matchesInvoiceReceipt(receipt, payload) || !await completeInvoice(jobId, number)) return pending(number, 502);

    if (!sendEmail) return NextResponse.json({success: true, jobSaved: true, invoiceNumber: number});
    let emailSent = false;
    try {
      const customer = prepared.customer;
      const to = customer.Addresses?.[0]?.Email || "ahvwpl@gmail.com";
      const subject = "Invoice - " + number;
      if (sendPdfEmail) {
        const pdf = await fetchInvoicePdf({...client, uid});
        await sendInvoicePdfEmail({to, subject, pdf, text: "Please find attached your invoice.", filename: subject + ".pdf"});
        emailSent = true;
      } else {
        const name = customer.CompanyName || [customer.FirstName, customer.LastName].filter(Boolean).join(" ");
        const email = await client.post("Sale/Invoice/Item/" + uid + "/Email", {
          FormTemplate: "AHVW - Service",
          To: [{Email: to, Name: name}],
          From: {Email: "ahvw@gmail.com", Name: "AHVW Pty. Ltd."},
          Subject: subject, Message: "Please find attached your invoice.",
        });
        emailSent = email.ok;
      }
    } catch {
      // The accounting receipt is already final. An email failure does not change it.
    }
    return NextResponse.json({success: true, jobSaved: true, invoiceNumber: number, emailSent});
  } catch {
    if (attempted) return pending(attempted, 502);
    return rejected(409, "Invoice could not be revalidated. Open a fresh preview.");
  }
}
