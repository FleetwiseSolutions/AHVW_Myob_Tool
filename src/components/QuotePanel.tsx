"use client";
import {useRef,useState} from "react";
import type {Quote} from "@/lib/workshopQuote";
import {formatMoney} from "@/lib/format";

type Summary=Pick<Quote,"id"|"date"|"version"|"delivery"|"recipient"|"po">&{total:number};
type Approval={approval:string;expires:number;recipient:string|null;matches:boolean;configured:boolean;total:number;customer:string};
export default function QuotePanel({jobId,history,auth}:{jobId:string;history:Summary[];auth?:Approval}){
  const q=history[0];
  const [po,setPO]=useState(q?.po||"");
  const [action,confirm]=useState("");
  const [error,show]=useState("");
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  const btn="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-blue-900 disabled:opacity-50";
  function link(row:Summary){
    return <a key={row.id} target="_blank" rel="noreferrer" className="block py-1 text-blue-800 underline"
      href={"/api/myob/workshop-quote?"+new URLSearchParams({job:jobId,id:row.id})}>
      Q{row.id} · v{row.version} · {row.date} · {formatMoney(row.total)} · View PDF ↗</a>;
  }
  async function save(){
    if(lock.current||!auth||!action)return;
    lock.current=true;setBusy(true);
    try{
      const res=await fetch("/api/myob/workshop-quote",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({jobId,action,po,expires:auth.expires,approval:auth.approval,confirmed:true})});
      const data=await res.json();
      if(!res.ok||!data.ok)throw Error(data.error||"Refresh to check the saved result.");
      window.location.reload();
    }catch(e){show(e instanceof Error?e.message:"Check the quote status before retrying.");confirm("");setBusy(false);}
  }
  if(!q&&!auth)return null;
  return <section aria-label="Customer quote" className="my-4 space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-4">
    <h2 className="font-bold">Customer quote {q && "· Q"+q.id}</h2>
    {q && <>{link(q)}
      <p>{q.po ? "Customer PO · "+q.po : "PO optional"} · {q.delivery==="accepted"?"Email accepted for "+q.recipient:q.delivery?"Check delivery · "+q.delivery:"No email sent"}</p>
      {history.length>1 && <details><summary>Previous versions</summary>{history.slice(1).map(link)}</details>}</>}
    {auth && !error && <>
      {q&&!auth.matches&&<p role="alert">The customer, vehicle or charges changed. Review the current charges. Clear any previous PO or issue a revised quote.</p>}
      {!auth.configured && <p>Email delivery is unavailable. You can still save the quote and download its PDF.</p>}
      {!action && q?.delivery!=="sending" && <>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btn} onClick={()=>confirm("save")}>{q?"Create revised quote":"Create Quote"}</button>
          {q&&auth.matches&&!q.delivery&&!q.po&&auth.configured&&auth.recipient&&<button type="button" className={btn} onClick={()=>confirm("send")}>Email Quote</button>}
        </div>
        {q&&!auth.recipient&&<p>No verified primary MYOB email address.</p>}
        {q?.po&&!auth.matches&&<button type="button" className={btn} onClick={()=>{setPO("");confirm("po")}}>Clear previous PO</button>}
        {q&&auth.matches&&<div className="flex flex-wrap items-end gap-2">
          <label className="block text-sm font-semibold">Customer PO number
            <input className="mt-1 block w-full rounded border bg-white p-2" maxLength={255} value={po} onChange={e=>setPO(e.target.value)}/></label>
          <button className={btn} type="button" disabled={po.trim()===(q.po||"")} onClick={()=>confirm("po")}>{po.trim()?"Save PO":"Clear PO"}</button>
        </div>}
      </>}
      {action&&<div className="space-y-2">
        <strong>{auth.customer} · {formatMoney(auth.total)} including GST</strong>
        <p>{action==="send"?"Send the saved PDF for Q"+q.id+" to "+auth.recipient+"?":
          action==="po"?(po.trim()?"Use "+po.trim()+" in the invoice PO field and vehicle details?":"Remove this PO and invoice normally?"):
          "Save these charges as a quote? This does not complete the job or send email. A PO is optional. A revision starts without a PO."}</p>
        <div className="flex flex-wrap gap-3"><button type="button" disabled={busy} className={btn} onClick={()=>confirm("")}>Cancel</button>
          <button type="button" disabled={busy} className="rounded bg-blue-800 px-4 py-2 text-white" onClick={save}>{busy?"Working…":action==="send"?"Confirm & Send Quote":action==="po"?"Confirm PO":"Confirm & Save Quote"}</button></div>
      </div>}
    </>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
