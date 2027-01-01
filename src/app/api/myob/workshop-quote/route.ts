import {cookies} from "next/headers";
import {ADMIN_COOKIE, rejected, sameOrigin, verifiedAdmin} from "@/lib/ahvwAdmin";
import {managementPreviewJob,quoteHistory,quoteWrite} from "@/lib/ahvwInvoiceDb";
import {validJobId,writesEnabled} from "@/lib/ahvwInvoicePolicy";
import {invoiceClient,matchesToken,prepareInvoice,reviewToken} from "@/lib/myobInvoice";
import {quoteDocument,quoteMatches,quoteAddress,quoteApproval} from "@/lib/workshopQuote";
import {quotePdf} from "@/lib/quotePdf";
import {sendInvoicePdfEmail} from "@/lib/invoiceEmail";
import {DEFAULT_COMMENT} from "@/lib/commentPresets";

export const dynamic="force-dynamic";
export const runtime="nodejs";

export async function GET(req:Request){
  if(!await verifiedAdmin())return rejected(401,"Administrator sign-in required");
  const params=new URL(req.url).searchParams,jobId=params.get("job");
  if(!validJobId(jobId))return rejected(400,"Invalid job");
  const q=(await quoteHistory(jobId)).find(row=>row.id===params.get("id"));
  if(!q)return rejected(404,"Quote unavailable");
  return new Response(new Uint8Array(quotePdf(q)),{headers:{"Content-Type":"application/pdf",
    "Cache-Control":"private, no-store","Content-Disposition":'inline; filename="AHVW-Quote-Q'+q.id+'.pdf"',
    "X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY"}});
}

export async function POST(req:Request){
  if(!sameOrigin(req)||!writesEnabled(process.env.AHVW_MYOB_WRITE_ENABLED)||!await verifiedAdmin())return rejected(403,"Administrator access required");
  let attempted=false;
  try {
    const {jobId,action,po,expires,approval,confirmed}=await req.json();
    const stale=()=>rejected(409,"Job, quote or customer changed. Refresh before continuing.");
    if(!validJobId(jobId)||!["save","po","send"].includes(action)||confirmed!==true||
        !Number.isSafeInteger(expires)||expires<=Date.now())return stale();
    const jar=await cookies(),secret=jar.get(ADMIN_COOKIE)?.value,token=jar.get("myob_access_token")?.value;
    if(!secret||!token)return rejected(401,"Reconnect MYOB.");
    const job=await managementPreviewJob(jobId);
    if(!job||job.historical||!["IN_PROGRESS","COMPLETED","CASH"].includes(job.status)||job.billingReview?.attemptNumber)return stale();
    const [q]=await quoteHistory(jobId);
    const prepared=await prepareInvoice(job.dateOut?job:{...job,dateOut:job.dateIn},DEFAULT_COMMENT,invoiceClient(token));
    const recipient=quoteAddress(prepared),document=quoteDocument(prepared);
    if(expires<=Date.now()||!matchesToken(quoteApproval(secret,reviewToken(secret,job,prepared),q,recipient,expires),approval))return stale();
    const args={id:q?.id,previous:q?.po,delivery:q?.delivery,snapshot:job};
    if(action==="save"){
      const id=await quoteWrite(jobId,"save",{...args,document});
      return Response.json({ok:true,id});
    }
    if(!q||(!quoteMatches(document,q)&&!(action==="po"&&po==="")))return stale();
    if(action==="po"){
      if(typeof po!=="string"||po.length>255||/[\x00-\x1f]/.test(po))return rejected(400,"Enter a valid PO number.");
      await quoteWrite(jobId,"po",{...args,po:po.trim()||null});
      return Response.json({ok:true});
    }
    if(!recipient||q.delivery||q.po||!process.env.RESEND_API_KEY||!process.env.EMAIL_FROM)return rejected(409,"Check customer address and email configuration.");
    const pdf=quotePdf(q);
    await quoteWrite(jobId,"reserve",{...args,recipient});
    attempted=true;
    try {
      await sendInvoicePdfEmail({to:recipient,pdf,filename:"AHVW-Quote-Q"+q.id+".pdf",
        subject:"AHVW quote Q"+q.id+" - "+document.registration,
        text:"Please find our quote attached. Please reply with the purchase order number and quote reference to approve the work."});
    } catch {
      await quoteWrite(jobId,"uncertain",{id:q.id});
      throw Error();
    }
    await quoteWrite(jobId,"accepted",{id:q.id});
    return Response.json({ok:true});
  } catch {
    return Response.json({error:attempted?"Delivery unconfirmed. Check the email provider before taking further action.":"Unable to verify the change. Refresh the quote and check its status."},{status:409});
  }
}
