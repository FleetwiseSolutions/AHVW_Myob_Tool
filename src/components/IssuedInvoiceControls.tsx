"use client";

import {useRef,useState} from "react";
import {formatMoney} from "@/lib/format";

type Props = {jobId:string; number:string; total:number; customer:string;
  mail:{email:string; approval:string; expires:number} | null};

export default function IssuedInvoiceControls({jobId,number,total,customer,mail}:Props) {
  const [step,setStep] = useState("ready");
  const [message,setMessage] = useState("");
  const lock = useRef(false);
  const endpoint = "/api/myob/issued-invoice";
  const url = endpoint + "?" + new URLSearchParams({job:jobId,number});
  const btn = "rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-blue-800";
  async function send() {
    if (!mail || step !== "confirm" || lock.current) return;
    lock.current = true;
    setStep("sending");
    try {
      const response = await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({jobId,confirm:true,approval:mail.approval,expires:mail.expires})});
      const result = await response.json();
      setMessage(response.ok && result.accepted ? "MYOB accepted the email for " + mail.email + "." :
        result.error || "Check MYOB before sending again.");
    } catch {
      setMessage("Email status unknown. Check MYOB before sending again.");
    } finally {
      setStep("done");
    }
  }
  return <section aria-label="Invoice actions" className="space-y-3">
    <div className="flex flex-wrap gap-2">
      <a className={btn} href={url} target="_blank" rel="noopener noreferrer">View Invoice PDF ↗</a>
      <a className={btn} href={url + "&download=1"} download>Download Invoice</a>
      {step === "ready" && <button type="button" className={btn+" disabled:opacity-50"} disabled={!mail}
        onClick={()=>setStep("confirm")}>Email Invoice</button>}
    </div>
    {!mail && <p className="text-sm">Email unavailable. Check the primary MYOB customer email and sending permissions.</p>}
    {step === "confirm" && mail && <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-4">
      <h2 className="font-bold">Email invoice {number} · {formatMoney(total)}</h2>
      <p className="break-words">Send the MYOB invoice PDF to {customer} at <strong>{mail.email}</strong>?</p>
      <div className="flex flex-wrap gap-3">
        <button type="button" className={btn} onClick={()=>setStep("ready")}>Cancel</button>
        <button type="button" className="rounded-lg bg-blue-700 px-4 py-3 text-white" onClick={send}>Confirm &amp; Send Email</button>
      </div>
    </div>}
    <p role="status">{step === "sending" ? "Sending through MYOB…" : message}</p>
  </section>;
}
