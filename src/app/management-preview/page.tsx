import QuotePanel from "@/components/QuotePanel";
import {quoteHistory} from "@/lib/ahvwInvoiceDb";
import {applyQuote,quoteAddress,quoteDocument,quoteMatches,quoteApproval} from "@/lib/workshopQuote";
import IssuedInvoiceControls from "@/components/IssuedInvoiceControls";
import {approvalFor,issuedInvoice,recipientFor} from "@/lib/issuedInvoice";
import ManagementInvoiceAction from "@/components/ManagementInvoiceAction";
import { canSubmit, managementToken } from "@/lib/managementInvoice";
import { ADMIN_COOKIE } from "@/lib/ahvwAdmin";
import { preflightInvoice } from "@/lib/ahvwInvoiceDb";
import { writesEnabled } from "@/lib/ahvwInvoicePolicy";
import { reviewToken } from "@/lib/myobInvoice";
import { cookies } from "next/headers";
import { verifiedAdmin } from "@/lib/ahvwAdmin";
import { managementPreviewJob, type HistoricalJob } from "@/lib/ahvwInvoiceDb";
import { validJobId } from "@/lib/ahvwInvoicePolicy";
import { DEFAULT_COMMENT } from "@/lib/commentPresets";
import { invoiceClient, prepareInvoice } from "@/lib/myobInvoice";
import { formatMoney } from "@/lib/format";
import InvoicePreview from "@/components/InvoicePreview";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const metadata = {title: "AHVW · Invoice review"};

function Notice({message, login}: {message: string; login?: "admin" | "myob"}) {
  return <div role="status" className="m-5 space-y-4 rounded-xl border bg-white p-6">
    <p>{message}</p>
    {login && <><a className="inline-block rounded-lg bg-blue-700 px-4 py-3 text-white"
      href={login === "admin" ? "/" : "/api/myob/auth"} target="_blank" rel="noopener noreferrer">
      {login === "admin" ? "Sign in to AHVW Invoice Tool" : "Connect to MYOB"}</a>
      <p>Return to Management and select Refresh preview after connecting.</p></>}
  </div>;
}

async function originalInvoice(job: HistoricalJob, token: string, manage: boolean) {
  const client = invoiceClient(token);
  const invoice = await issuedInvoice(job,client);
  if (!invoice) return <Notice message="No verified original MYOB item invoice is available for this job. Historical amounts have not been recalculated." />;
  const {receipt,number,total,balance,applied,label,lines} = invoice;
  const admin = (await cookies()).get(ADMIN_COOKIE)?.value;
  const controls = manage && job.status === "INVOICED";
  const email = controls && admin && writesEnabled(process.env.AHVW_MYOB_WRITE_ENABLED)
    ? await recipientFor(invoice,client).catch(()=>null) : null;
  const expires = Date.now()+600000;
  const mail = email && admin ? {email,expires,approval:approvalFor(admin,job.id,invoice,email,expires)} : null;
  return <main className="space-y-4 bg-white p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-xl font-bold">MYOB invoice {number}</h1>
      <span className="rounded-lg bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-900">{label} · MYOB {receipt.Status || "status unavailable"}</span>
    </div>
    <p>{job.customerName} · {receipt.Date?.slice(0,10)} · {receipt.CustomerPurchaseOrderNumber}</p>
    <dl className="grid gap-3 rounded-xl border bg-slate-50 p-4 sm:grid-cols-3">
      {([["Invoice total",total],["Paid or credited",applied],["Outstanding balance",balance]] as const).map(([title,value]) =>
        <div key={title}><dt className="text-sm text-slate-600">{title}</dt>
          <dd className="text-xl font-bold">{value === null ? "Unavailable" : formatMoney(value)}</dd></div>)}
    </dl>
    {controls && <IssuedInvoiceControls jobId={job.id} number={number} total={total} customer={job.customerName} mail={mail} />}
    <h2 className="font-semibold">Original invoice lines</h2>
    {lines.map((line, index) => <div key={index} className="flex justify-between gap-4 border-b pb-2">
      <span className="whitespace-pre-line">{line.Description}</span>
      {line.Type === "Transaction" && <span>{line.ShipQuantity ?? line.UnitCount} × {
        line.UnitPrice == null ? "—" : formatMoney(line.UnitPrice)} · {line.Total == null ? "—" : formatMoney(line.Total)}</span>}
    </div>)}
    <div className="text-right">
      {receipt.Subtotal != null && <p>Subtotal {formatMoney(receipt.Subtotal)}</p>}
      {receipt.TotalTax != null && <p>Tax {formatMoney(receipt.TotalTax)}</p>}
      <strong>Total {formatMoney(total)}</strong>
    </div>
    <p className="whitespace-pre-line">{receipt.Comment}</p>
  </main>;
}

export default async function ManagementPreview({searchParams}: {searchParams: Promise<{job?: string; actions?: string}>}) {
  if (!(await verifiedAdmin())) return <Notice message="Your Invoice Tool administrator session is required." login="admin" />;
  const {job:id, actions} = await searchParams;
  const allow = actions === "confirm" && writesEnabled(process.env.AHVW_MYOB_WRITE_ENABLED);
  if (!validJobId(id)) return <Notice message="Select a job in Management." />;
  try {
    const job = await managementPreviewJob(id);
    if (!job || job.id !== id) return <Notice message="Job unavailable. Refresh the job in Management." />;
    const quotes=await quoteHistory(id);
    const history=quotes.map(({document,...q})=>({...q,total:document.total}));
    const latest=quotes[0];
    if (job.historical && !job.invoiceId?.trim()) return <Notice message="This job is already invoiced. No original MYOB invoice number is linked." />;
    const token = (await cookies()).get("myob_access_token")?.value;
    if (!token) return <Notice message="Connect to MYOB to verify the customer, items and GST." login="myob" />;
    if (job.historical) return <><QuotePanel jobId={id} history={history}/>{await originalInvoice(job, token, actions === 'manage')}</>;
    if (job.billingReview?.attemptNumber) return allow
      ? <ManagementInvoiceAction jobId={id} pending={job.billingReview.attemptNumber} />
      : <Notice message="Invoice verification pending. Check its status in the Invoice Tool." />;
    const provisional = !job.dateOut;
    const prepared = await prepareInvoice(provisional ? {...job, dateOut: job.dateIn} : job, DEFAULT_COMMENT, invoiceClient(token));
    const {billing, lines, customerLines, ...summary} = prepared.review;
    const admin = (await cookies()).get(ADMIN_COOKIE)?.value;
    const expires = Date.now() + 10 * 60_000;
    const recipient=quoteAddress(prepared);
    const auth=allow && admin && ["IN_PROGRESS","COMPLETED","CASH"].includes(job.status) ? {
      expires,recipient,total:summary.total,customer:billing.customerName,
      matches:!latest||quoteMatches(quoteDocument(prepared),latest),
      configured:!!(process.env.RESEND_API_KEY&&process.env.EMAIL_FROM),
      approval:quoteApproval(admin,reviewToken(admin,job,prepared),latest,recipient,expires)
    }:undefined;
    const approved=applyQuote(prepared,latest);
    const eligible = approved && allow && admin && canSubmit(job) &&
      await preflightInvoice(id, job.status === "IN_PROGRESS").catch(() => false);
    return <main className="bg-white p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-bold">{billing.customerName}</h1>
        <span className="rounded bg-green-50 px-3 py-1 text-sm text-green-800">MYOB customer, items, income accounts and GST verified</span>
      </div>
      <p className="mt-1 text-sm">{job.serviceString} · {job.status.replaceAll("_"," ")} · {summary.optionOne ? "Option 1" : "Existing invoice calculation"}</p>
      {summary.legacyTimeLines.length>0 && <p className="mt-2 text-amber-800">Check saved hours for {summary.legacyTimeLines.join(", ")}. This older job uses the original quantity because no employee time or invoice override is recorded.</p>}
      {provisional && <p className="mt-2 text-amber-800">Provisional date from Date In. No Date Out recorded.</p>}
      <InvoicePreview preview={{
        ...summary, jobId: id, invoiceComment: DEFAULT_COMMENT, customer: billing.customerName,
        date: billing.jobDate, purchaseOrder: prepared.payload.CustomerPurchaseOrderNumber,
        notes: prepared.payload.Lines.filter(line => line.Type === "Header").map(line => line.Description),
        lines: lines.map(({item, ...line}) => ({...line, itemNumber: prepared.items.get(item)})),
        customerLines: customerLines.map(({id, description, quantity, price, subtotal, fitting}) =>
          ({id, description, quantity, price, subtotal, fitting})),
      }} />
      <QuotePanel jobId={id} history={history} auth={auth}/>
      {eligible && admin ? <ManagementInvoiceAction jobId={id} approval={{
        token:managementToken(admin, reviewToken(admin, job, prepared), expires),
        expires, confirmStatus:job.status, invoiceComment:DEFAULT_COMMENT,
        customer:billing.customerName, registration:billing.vehicleRegistration, total:summary.total,
      }} /> : <p className="mt-4">Preview only. {!approved ? "Check the quote delivery or clear a PO attached to changed charges." : provisional ? "Record Date Out before invoicing." :
        !canSubmit(job) ? "This job is not eligible for invoicing." : "Invoice creation is unavailable in this view."}</p>}
    </main>;
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "MYOB could not verify the invoice data.") return <Notice message="MYOB verification failed. Check the connection and refresh the preview." login="myob" />;
    return <Notice message={/^(Record time or set|Review the saved hourly rate|MYOB|The job|The MYOB|Review every|Check |Add invoice|Job billing|Select a mapped|This job|A mapped)/.test(message)
      ? message : "Unable to verify this invoice. Refresh the preview and try again."} />;
  }
}
