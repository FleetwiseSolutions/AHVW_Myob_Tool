import {cookies} from "next/headers";
import {ADMIN_COOKIE, rejected, sameOrigin, verifiedAdmin} from "@/lib/ahvwAdmin";
import {managementPreviewJob} from "@/lib/ahvwInvoiceDb";
import {validJobId, writesEnabled} from "@/lib/ahvwInvoicePolicy";
import {invoiceClient, matchesToken} from "@/lib/myobInvoice";
import {approvalFor, issuedInvoice, recipientFor} from "@/lib/issuedInvoice";
import {fetchInvoicePdf, MYOB_FORM_TEMPLATE} from "@/lib/invoiceEmail";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function lookup(id: unknown) {
  if (!validJobId(id) || !(await verifiedAdmin())) return null;
  const jar = await cookies();
  const token = jar.get("myob_access_token")?.value;
  const secret = jar.get(ADMIN_COOKIE)?.value;
  if (!token || !secret) return null;
  const job = await managementPreviewJob(id);
  if (!job?.historical || job.status !== "INVOICED" || job.id !== id) return null;
  const client = invoiceClient(token);
  const invoice = await issuedInvoice(job, client);
  return invoice && {client, invoice, secret, job};
}

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const data = await lookup(params.get("job"));
    if (!data || data.invoice.number !== params.get("number")) return rejected(409,"Refresh the invoice and check your sign-in.");
    const {client,invoice} = data;
    const pdf = await fetchInvoicePdf({...client,uid:invoice.uid});
    if (pdf.subarray(0,5).toString() !== "%PDF-") throw Error();
    const mode = params.get("download") === "1" ? "attachment" : "inline";
    return new Response(new Uint8Array(pdf),{headers:{
      "Content-Type":"application/pdf", "Content-Disposition":mode + '; filename="Invoice-' + invoice.number + '.pdf"',
      "Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff",
      "Referrer-Policy":"no-referrer","X-Frame-Options":"DENY",
    }});
  } catch {
    return rejected(502,"MYOB PDF unavailable. Reconnect MYOB and refresh the invoice.");
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request) || !writesEnabled(process.env.AHVW_MYOB_WRITE_ENABLED)) return rejected(403,"Email unavailable.");
  let sending = false;
  try {
    const {jobId, expires, approval, confirm} = await request.json();
    if (confirm !== true || !Number.isSafeInteger(expires) || expires <= Date.now()) return rejected(409,"Refresh MYOB status before sending.");
    const data = await lookup(jobId);
    if (!data) return rejected(401,"Sign in and refresh MYOB status.");
    const {invoice,client,secret,job} = data;
    const email = await recipientFor(invoice,client);
    if (!email || expires <= Date.now() || !matchesToken(approvalFor(secret,job.id,invoice,email,expires),approval)) {
      return rejected(409,"Invoice or recipient changed. Refresh MYOB status.");
    }
    sending = true;
    const result = await client.post("Sale/Invoice/Item/" + invoice.uid + "/Email",{
      FormTemplate:MYOB_FORM_TEMPLATE, To:[{Email:email,Name:job.customerName}],
      From:{Email:"ahvw@gmail.com",Name:"AHVW Pty. Ltd."}, Subject:"Invoice - " + invoice.number,
      Message:"Please find attached your invoice.",
    });
    if (!result.ok) throw Error();
    return Response.json({accepted:true},{headers:{"Cache-Control":"no-store"}});
  } catch {
    return Response.json({error:sending ? "Delivery unconfirmed. Check MYOB before sending again." :
      "Unable to verify the recipient. Refresh MYOB status."},{status:502,headers:{"Cache-Control":"no-store"}});
  }
}
