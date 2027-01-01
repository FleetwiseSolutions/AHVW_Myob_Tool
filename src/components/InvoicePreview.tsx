"use client";

import { useState } from "react";
import { formatMoney } from "@/lib/format";

type CustomerLine = {id: string; description: string; quantity: number; price: number; subtotal: number; fitting?: boolean};
type AdminLine = CustomerLine & {
  itemNumber?: string; actualMinutes?: number; standardPerUnit?: number; standardTotal?: number; invoiceHours?: number;
};
type Income = {item: string; account: string; amount: number};
export type InvoicePreviewData = {
  allocation: {parts: Income; service: Income};
  token: string; jobId: string; invoiceComment: string; customer: string; date: string; purchaseOrder: string; notes: string[];
  optionOne: boolean; lines: AdminLine[]; customerLines: CustomerLine[]; subtotal: number; gst: number; total: number;
  actualMinutes: number; unallocatedMinutes: number; standardTotal: number; invoiceHours: number; fixedTotal: number;
};

const hours = (value: number | undefined) =>
  value === undefined ? "—" : value.toLocaleString("en-AU", {maximumFractionDigits: 4}) + " h";

export default function InvoicePreview({preview}: {preview: Omit<InvoicePreviewData, "token">}) {
  const [customerView, setCustomerView] = useState(false);
  const display = customerView ? preview.customerLines : preview.lines;
  return <section aria-label="Invoice preview" className="mt-6 space-y-4 border-t border-slate-200 pt-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-base font-semibold">{customerView ? "Customer invoice preview" : "Admin invoice review"}</h3>
      <button type="button" onClick={() => setCustomerView(!customerView)}
        className="rounded border border-slate-300 px-3 py-2 text-sm">
        {customerView ? "Show admin review" : "Show customer invoice"}
      </button>
    </div>
    {customerView ? <div className="space-y-2 text-sm">
      <p><strong>{preview.customer}</strong> · {preview.date.slice(0, 10)} · {preview.purchaseOrder}</p>
      {preview.notes.map((note, index) => <p className="whitespace-pre-wrap" key={index}>{note}</p>)}
    </div> : <div className="space-y-2">
      <dl className="grid grid-cols-2 gap-3 rounded bg-slate-50 p-3 text-sm sm:grid-cols-4">
        <div><dt>Mechanic actual</dt><dd className="font-semibold">{hours(preview.actualMinutes / 60)}</dd></div>
        <div><dt>Standard total</dt><dd className="font-semibold">{hours(preview.standardTotal)}</dd></div>
        {preview.optionOne && <>
          <div><dt>Invoiced by the hour</dt><dd className="font-semibold">{hours(preview.invoiceHours)}</dd></div>
          <div><dt>Fixed services ex. GST</dt><dd className="font-semibold">{formatMoney(preview.fixedTotal)}</dd></div>
        </>}
      </dl>
      <section aria-label="Income Allocation Summary" className="rounded-lg border border-slate-200 p-3 text-sm">
        <h4 className="font-semibold">Income Allocation Summary</h4>
        <p className="text-xs text-slate-600">Verified MYOB sales accounts · Excluding GST</p>
        <dl className="mt-2 divide-y divide-slate-100 tabular-nums">
          {(["parts", "service"] as const).map(key => {
            const row = preview.allocation[key];
            return <div key={key} className="flex items-center justify-between gap-2 py-2">
              <dt>{key === "parts" ? "Parts" : "Services & labour"}
                <span className="block text-xs text-slate-600">MYOB {row.item} · {row.account}</span>
              </dt>
              <dd className="font-medium">{formatMoney(row.amount)}</dd>
            </div>;
          })}
          <div className="flex justify-between gap-2 pt-2 font-semibold">
            <dt>Total revenue ex. GST</dt><dd>{formatMoney(preview.subtotal)}</dd>
          </div>
        </dl>
      </section>
      {preview.unallocatedMinutes > 0 && <p className="text-sm">Whole-job time awaiting allocation {hours(preview.unallocatedMinutes / 60)}</p>}
    </div>}
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="bg-slate-50 text-right">
          <th className="p-2 text-left">Description</th>
          {!customerView && <><th className="p-2">Std / unit</th><th className="p-2">Std total</th>
            <th className="p-2">Mechanic</th><th className="p-2">Invoice hours</th></>}
          <th className="p-2">Qty</th><th className="p-2">Unit price</th><th className="p-2">Line total</th>
        </tr></thead>
        <tbody className="divide-y divide-slate-100">
          {display.map((line: AdminLine) => <tr key={line.id} className={line.fitting ? "bg-slate-50" : ""}>
            <td className={line.fitting ? "py-2 pl-5 pr-2" : "p-2"}>
              <span className="whitespace-pre-line">{line.description}</span>
              {!customerView && line.itemNumber && <small className="block text-slate-500">MYOB {line.itemNumber}</small>}
            </td>
            {!customerView && <>
              <td className="p-2 text-right">{hours(line.standardPerUnit)}</td>
              <td className="p-2 text-right">{hours(line.standardTotal)}</td>
              <td className="p-2 text-right">{hours(line.actualMinutes === undefined ? undefined : line.actualMinutes / 60)}</td>
              <td className="p-2 text-right">{hours(line.invoiceHours)}</td>
            </>}
            <td className="p-2 text-right tabular-nums">{line.quantity}</td>
            <td className="p-2 text-right tabular-nums">{formatMoney(line.price)}</td>
            <td className="p-2 text-right tabular-nums">{formatMoney(line.subtotal)}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
    <dl className="ml-auto max-w-64 space-y-2 text-sm">
      <div className="flex justify-between"><dt>Subtotal ex. GST</dt><dd>{formatMoney(preview.subtotal)}</dd></div>
      <div className="flex justify-between"><dt>GST (10%)</dt><dd>{formatMoney(preview.gst)}</dd></div>
      <div className="flex justify-between border-t pt-2 font-semibold"><dt>Total incl. GST</dt><dd>{formatMoney(preview.total)}</dd></div>
    </dl>
    {customerView && preview.invoiceComment && <p className="whitespace-pre-wrap text-sm">{preview.invoiceComment}</p>}
  </section>;
}
