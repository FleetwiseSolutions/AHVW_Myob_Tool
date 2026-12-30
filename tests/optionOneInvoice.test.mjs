import {test} from "node:test";
import assert from "node:assert/strict";
import {register} from "node:module";
import {invoiceReview} from "../src/lib/ahvwInvoiceBilling.ts";
register("data:text/javascript," + encodeURIComponent(
  "export function resolve(id, context, next) { return next(id === './ahvwInvoiceBilling' ? id + '.ts' : id, context); }"
), import.meta.url);
const {prepareInvoice, reviewToken, matchesToken, matchesInvoiceReceipt} = await import("../src/lib/myobInvoice.ts");

function jobForMockup() {
  const data = [
    ["42AMB","Side direction LED light",1,18.50,"Physical Part",0.5,30],
    ["BSERVICE","B Service - trailer",1,320,"Fixed Charge Repair",3,135],
    ["HUB","Hub play endfloat service",1,35,"Fixed Charge Repair",0.25,15],
    ["WIRING","Electrical wiring repair",1,0,"Other Repair",0,45],
    ["ROOF","Repair roof support bar",1,0,"Other Repair",0,30],
    ["SP0011FA","Trailer air spring",4,165,"Physical Part",1,240],
  ];
  const lines = Object.fromEntries(data.map(([id,,,,approvedType,standardPerUnit,actualMinutes]) =>
    [id,{approvedType,standardPerUnit,actualMinutes,invoiceHours:null}]));
  return {
    id:"synthetic-job", customerId:"acme", vehicleId:"trailer", Customer:{name:"Acme"}, Vehicle:{registration:"TEST",type:"TIPPER"},
    type:"B_SERVICE",dateOut:"2026-12-31",vehicleRegistration:"TEST",
    JobPart:data.map(([id,invoiceDisplay,quantity,sellPrice]) => ({
      id,quantity,sellPrice,Part:{manufacturingPartNumber:id,invoiceDisplay,myobAccountUID:"item-"+id},
    })),
    billingReview:{optionOne:true,rate:100,rateItem:"labour",unallocatedMinutes:0,lines},
  };
}

test("matches the approved mockup line order, labour mapping and GST", () => {
  const preview = invoiceReview(jobForMockup());
  assert.deepEqual(preview.customerLines.map(line => [line.id,line.quantity,line.item,line.subtotal]), [
    ["42AMB",1,"item-42AMB",18.50],
    ["42AMB:fitting",0.5,"labour",50],
    ["BSERVICE",1,"item-BSERVICE",320],
    ["HUB",1,"item-HUB",35],
    ["WIRING",0.75,"labour",75],
    ["ROOF",0.5,"labour",50],
    ["SP0011FA",4,"item-SP0011FA",660],
    ["SP0011FA:fitting",4,"labour",400],
  ]);
  assert.equal(preview.actualMinutes,495);
  assert.equal(preview.standardTotal,7.75);
  assert.equal(preview.invoiceHours,5.75);
  assert.equal(preview.fixedTotal,355);
  assert.deepEqual([preview.subtotal,preview.gst,preview.total],[1608.50,160.85,1769.35]);
});

test("actual minutes take precedence for fitting when higher than the quantity allowance", () => {
  const job = jobForMockup();
  job.billingReview.lines.SP0011FA.actualMinutes=270;
  assert.equal(invoiceReview(job).customerLines.at(-1).quantity,4.5);
});

test("blank restores default and explicit zero waives physical and other repair labour", () => {
  const job = jobForMockup();
  job.billingReview.lines.SP0011FA.invoiceHours=0;
  job.billingReview.lines.WIRING.invoiceHours=0;
  const preview=invoiceReview(job);
  assert.equal(preview.customerLines.some(line => line.id === "SP0011FA:fitting" || line.id === "WIRING"),false);
  assert.equal(preview.lines.find(line => line.id === "WIRING").invoiceHours,0);
  job.billingReview.lines.SP0011FA.invoiceHours=null;
  assert.equal(invoiceReview(job).customerLines.at(-1).quantity,4);
});

test("requires classification and keeps Service Hours Summary out of Option 1", () => {
  const job=jobForMockup();
  for (const status of [null,"Service Hours Summary"]) {
    job.billingReview.lines.HUB.approvedType=status;
    assert.throws(() => invoiceReview(job), /Review every job line/);
  }
  job.billingReview.optionOne=false;
  assert.equal(invoiceReview(job).customerLines.length,6);
});

test("binds the approved MYOB sale items and GST to the preview and recovery receipt", async () => {
  const job=jobForMockup();
  const uid=i => "00000000-0000-4000-8000-" + String(i).padStart(12,"0");
  job.JobPart.forEach((line,index) => {line.Part.myobAccountUID=uid(index+1);});
  job.billingReview.rateItem=uid(9);
  let rate=10;
  const client={
    async list(path) {
      return path === "Contact/Customer" ? [{UID:uid(10),CompanyName:"Acme"}] :
        [{UID:uid(11),Code:"GST",Rate:rate}];
    },
    async get(path) {
      const UID=path.split("/").at(-1);
      return {UID,Number:"MYOB-"+UID.slice(-2),IsSold:true};
    },
  };
  const prepared=await prepareInvoice(job,"Approved",client);
  const payload={...prepared.payload,Number:"A261231120000"};
  const goods=payload.Lines.filter(line => line.Type === "Transaction");
  assert.deepEqual(goods.map(line => line.Item.UID),[uid(1),uid(9),uid(2),uid(3),uid(9),uid(9),uid(6),uid(9)]);
  assert.ok(goods.every(line => line.TaxCode.UID === uid(11)));
  assert.equal(payload.IsTaxInclusive,false);
  assert.equal(matchesInvoiceReceipt(payload,payload),true);
  const wrong=structuredClone(payload);
  wrong.Lines[2].ShipQuantity=5;
  assert.equal(matchesInvoiceReceipt(wrong,payload),false);
  const token=reviewToken("session",job,prepared);
  job.billingReview.lines.SP0011FA.actualMinutes=241;
  const revised=await prepareInvoice(job,"Approved",client);
  assert.equal(matchesToken(reviewToken("session",job,revised),token),false);
  rate=0;
  await assert.rejects(prepareInvoice(job,"Approved",client),/active GST code at 10%/);
});
