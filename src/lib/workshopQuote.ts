import {createHmac} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import type {prepareInvoice} from "./myobInvoice";

type Prepared = Awaited<ReturnType<typeof prepareInvoice>>;
export function quoteDocument(p:Prepared) {
  const {billing,customerLines,subtotal,gst,total}=p.review;
  return {customer:billing.customerName,customerId:billing.customerId,uid:p.payload.Customer.UID,
    registration:billing.vehicleRegistration, job:billing.jobType,
    notes:p.payload.Lines.filter(l=>l.Type==="Header").map(l=>l.Description),
    lines:customerLines.map(({description,quantity,price,subtotal})=>({description,quantity,price,subtotal})),
    subtotal,gst,total};
}
export type QuoteDocument=ReturnType<typeof quoteDocument>;
export type Quote={id:string;date:string;version:number;document:QuoteDocument;delivery:string|null;recipient:string|null;po:string|null};
export function quoteAddress(p:Prepared){
  const email=p.customer.Addresses?.[0]?.Email?.trim();
  return email && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email) ? email : null;
}
export function quoteApproval(secret:string,review:string,quote:Quote|undefined,email:string|null,expires:number){
  return createHmac("sha256",secret).update(JSON.stringify(["quote",review,quote?.id,quote?.po,quote?.delivery,email,expires])).digest("hex");
}
export function quoteMatches(d:QuoteDocument,q:Quote) {
  // PO and descriptive comments can change. Recheck identity, scope and every charge.
  const {notes:oldNotes,...before}=q.document;
  const {notes:newNotes,...after}=d;
  return !!oldNotes && !!newNotes && isDeepStrictEqual(before,after);
}
export function applyQuote(p:Prepared,q?:Quote){
  if(!q) return true;
  if(q.delivery==="sending")return false;
  if(!q.po)return true;
  if(!quoteMatches(quoteDocument(p),q))return false;
  p.payload.CustomerPurchaseOrderNumber=q.po;
  p.payload.Lines[0].Description += "\nCustomer PO: "+q.po+"\nQuote: Q"+q.id+" · "+p.review.billing.jobType;
  return true;
}
