import {test} from "node:test";
import assert from "node:assert/strict";
import {quotePdf} from "../src/lib/quotePdf.ts";
import {quoteDocument,applyQuote,quoteApproval,quoteAddress} from "../src/lib/workshopQuote.ts";
const p=()=>({customer:{Addresses:[{Email:"test@example.invalid"}]},review:{billing:{customerId:"a",customerName:"Demo",vehicleRegistration:"TEST",jobType:"Repair"},customerLines:[{description:"Air bag (pair)",quantity:1,price:200,subtotal:200,actualMinutes:90}],subtotal:200,gst:20,total:220},payload:{Lines:[{Type:"Header",Description:"Fleet No: 1"}],Customer:{UID:"mock"},CustomerPurchaseOrderNumber:"TEST - Repair"}});
const q={id:"11",date:"01/01/2027",version:1,document:quoteDocument(p()),po:null};
test("unquoted unchanged, optional PO, PO included in both fields",()=>{
 const v=p();assert.ok(applyQuote(v));assert.equal(applyQuote(v,q),true);
 assert.ok(applyQuote(v,{...q,po:"PO-2027"}));assert.equal(v.payload.CustomerPurchaseOrderNumber,"PO-2027");assert.match(v.payload.Lines[0].Description,/PO-2027/);
});
test("stale charges, customer changes and pending email block invoicing",()=>{
 const ok={...q,po:"12"};const x=p();x.review.customerLines[0].price=201;assert.ok(!applyQuote(x,ok));
 const y=p();y.payload.Customer.UID="other";assert.ok(!applyQuote(y,ok));assert.ok(!applyQuote(p(),{...ok,delivery:"sending"}));
});
test("quote approval binds recipient and version",()=>{
 const f=(email,q)=>quoteApproval("secret","review",q,email,1);
 assert.notEqual(f("a",q),f("b",q));assert.notEqual(f("a",q),f("a",{...q,id:"12"}));assert.equal(quoteAddress(p()),"test@example.invalid");
});
test("multipage PDF excludes mechanic data",()=>{
 const pdf=quotePdf({...q,document:{...q.document,lines:Array(100).fill(q.document.lines[0])}}).toString("latin1");
 assert.match(pdf,/^%PDF/);assert.match(pdf,/Page 2/);assert.ok(!pdf.includes("actualMinutes"));assert.ok(pdf.endsWith("%%EOF\n"));
});
