"use client";

import {useRef, useState} from "react";
import {formatMoney} from "@/lib/format";

type Props = {jobId: string; pending?: string; approval?: {
  token: string; expires: number; confirmStatus: string; invoiceComment: string;
  customer: string; registration: string; total: number;
}};

export default function ManagementInvoiceAction({jobId, pending, approval}: Props) {
  const busy = useRef(false);
  const [state, setState] = useState(pending ? "pending" : "ready");
  const [number, setNumber] = useState(pending);
  const [error, setError] = useState("");
  const active = approval?.confirmStatus === "IN_PROGRESS";
  const label = active ? "Complete Job & Create MYOB Invoice" : "Create MYOB Invoice";
  const button = "rounded-lg bg-blue-700 px-4 py-3 font-semibold text-white";
  async function submit(recover: boolean) {
    if (busy.current || (recover ? state !== "pending" : state !== "confirm" || !approval)) return;
    busy.current = true;
    setState("busy");
    setError("");
    try {
      const response = await fetch("/api/myob/create-invoice", {
        method: "POST", headers: {"Content-Type":"application/json"}, cache: "no-store",
        body: JSON.stringify(recover ? {jobId, recover:true} : {
          jobId, management:true, token:approval!.token, expires:approval!.expires,
          confirmStatus:approval!.confirmStatus, invoiceComment:approval!.invoiceComment,
          sendEmail:false, sendPdfEmail:false,
        }),
      });
      const result = await response.json();
      if (result.invoiceNumber) setNumber(result.invoiceNumber);
      if (response.ok && result.success && result.jobSaved && result.invoiceNumber) {
        setState("saved");
        window.parent.postMessage({type:"ahvw-invoiced", jobId}, "https://mgmt.ahvw.com.au");
      } else if (result.reviewRequired) {
        setState("pending");
        setError("MYOB has not yet confirmed the invoice. Check the original request before taking further action.");
      } else {
        setState("blocked");
        setError(result.error || "Refresh the preview and check the job status.");
      }
    } catch {
      setState("blocked");
      setError("Unable to confirm the outcome. Refresh the preview to check invoice status before continuing.");
    } finally {
      busy.current = false;
    }
  }
  return <section aria-label="MYOB submission" aria-live="polite" className="mt-5 space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-4">
    {state === "ready" && <button type="button" className={button} onClick={() => setState("confirm")}>{label}</button>}
    {state === "confirm" && approval && <>
      <h2 className="font-semibold">Confirm MYOB invoice · {approval.registration}</h2>
      <p>{approval.customer} · <strong>{formatMoney(approval.total)} including GST</strong></p>
      <p>{active && "This completes the job and ends mechanic editing. "}The job will be marked Invoiced after MYOB confirms the invoice. No email will be sent.</p>
      <div className="flex flex-wrap gap-3">
        <button type="button" className="rounded-lg border bg-white px-4 py-3" onClick={() => setState("ready")}>Cancel</button>
        <button type="button" className={button} onClick={() => submit(false)}>Confirm · {label}</button>
      </div>
    </>}
    {state === "busy" && <p>Checking MYOB. Keep this window open…</p>}
    {state === "saved" && <p>MYOB invoice {number} verified. Job marked Invoiced.</p>}
    {error && <p role="alert">{error}</p>}
    {state === "pending" && <>
      <p>Pending MYOB verification · {number}. Recovery only checks the recorded invoice.</p>
      <button type="button" className={button} onClick={() => submit(true)}>Recover invoice</button>
    </>}
  </section>;
}
