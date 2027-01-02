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
    ["WIRING","Electrical wiring repair",1,100,"Other Repair",0,45],
    ["ROOF","Repair roof support bar",1,100,"Other Repair",0,30],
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
      const part=[uid(1),uid(6)].includes(UID);
      return {UID,Number:part?"1044":"1015",IsSold:true,IsActive:true,IncomeAccount:{DisplayID:part?"4-1461":"4-1450"}};
    },
  };
  const prepared=await prepareInvoice(job,"Approved",client);
  assert.equal(prepared.review.allocation.parts.amount,678.50);
  assert.equal(prepared.review.allocation.service.amount,930);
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

const partsId="00000000-0000-4000-8000-000000000001";
const labourId="00000000-0000-4000-8000-000000000002";
function setup(optionOne=true) {
  const job=jobForMockup();
  job.billingReview.optionOne=optionOne;
  job.billingReview.rateItem=labourId;
  for(const line of job.JobPart) {
    line.Part.myobAccountUID=job.billingReview.lines[line.id].approvedType==="Physical Part"?partsId:labourId;
  }
  const client={
    async list(path){return path==="Contact/Customer"?[{UID:"customer",CompanyName:"Acme"}]:[{UID:"tax",Code:"GST",Rate:10}]},
    async get(path){
      const UID=path.split("/").at(-1);
      return {UID,IsActive:true,IsSold:true,Number:UID===partsId?"1044":"1015",
        IncomeAccount:{DisplayID:UID===partsId?"4-1461":"4-1450"}};
    }
  };
  return {client,job};
}
for (const option of [true,false]) {
  test("rejects incorrect fixed and physical item mappings, optionOne="+option,async()=>{
    for(const [index,wrong] of [[0,labourId],[1,partsId]]) {
      const {job,client}=setup(option);
      job.JobPart[index].Part.myobAccountUID=wrong;
      await assert.rejects(prepareInvoice(job,"",client),/income allocation/);
    }
  });
  test("rejects incorrect, missing or disabled income mappings, optionOne="+option,async()=>{
    for(const patch of [{IncomeAccount:{DisplayID:"4-0000"}},{IncomeAccount:null},{IsSold:false},{IsActive:false},{Number:"1000"}]) {
      const {job,client}=setup(option);
      const get=client.get;
      client.get=async path=>({...await get(path),...patch});
      await assert.rejects(prepareInvoice(job,"",client),/income allocation|inactive/);
    }
  });
}
test("uses 1015 for explicit labour items, keeping prices and quantities",async()=>{
  for (const name of ["Service Hours","Service Hours Truck"]) {
    const {job,client}=setup(false);
    job.billingReview.lines.WIRING.invoiceHours=job.billingReview.lines.ROOF.invoiceHours=0;
    const row=job.JobPart[0];
    row.Part.manufacturingPartNumber=name;
    row.Part.myobAccountUID=labourId;
    const review=(await prepareInvoice(job,"",client)).review;
    assert.equal(review.allocation.parts.amount,660);
    assert.equal(review.allocation.service.amount,373.5);
    row.Part.myobAccountUID=partsId;
    await assert.rejects(prepareInvoice(job,"",client),/1015/);
  }
});
test("legacy requires approval or reviewed catalogue type and excludes waived charges",async()=>{
  const {job,client}=setup(false);
    job.billingReview.lines.WIRING.invoiceHours=job.billingReview.lines.ROOF.invoiceHours=0;
  const timing=job.billingReview.lines.HUB;
  timing.approvedType=null;
  await assert.rejects(prepareInvoice(job,"",client),/Review every/);
  timing.catalogueReviewed=true;
  timing.catalogueType="Fixed Charge Repair";
  const review=(await prepareInvoice(job,"",client)).review;
  assert.equal(review.allocation.service.amount,355);
});
test("YV97UW example and labour income guard",async()=>{
  const {job,client}=setup();
  job.JobPart=job.JobPart.slice(0,1);
  job.JobPart[0].sellPrice=183;
  Object.assign(job.billingReview.lines["42AMB"],{actualMinutes:90,invoiceHours:2});
  const {review}=await prepareInvoice(job,"",client);
  assert.deepEqual([review.allocation.parts.amount,review.allocation.service.amount,review.subtotal,review.gst,review.total],[183,200,383,38.30,421.30]);
  job.billingReview.rateItem=partsId;
  await assert.rejects(prepareInvoice(job,"",client),/1015/);
});

for (const optionOne of [true,false]) test("variable service rates and hours, optionOne="+optionOne, async()=>{
  const {job,client}=setup(optionOne);
  const a=job.billingReview.lines.WIRING;
  job.JobPart[3].sellPrice=150;
  job.JobPart[3].quantity=7;
  a.actualMinutes=90;
  job.billingReview.rate=118;
  const row=()=>invoiceReview(job).customerLines.find(x=>x.id==="WIRING");
  assert.deepEqual([row().quantity,row().price,row().subtotal],[1.5,150,225]);
  assert.equal(invoiceReview(job).customerLines.find(x=>x.id==="ROOF").subtotal,50);
  a.invoiceHours=0.5;
  assert.equal(row().subtotal,75);
  assert.equal(row().actualMinutes,90);
  assert.ok((await prepareInvoice(job,"",client)).payload.Lines.some(x=>x.ShipQuantity===0.5 && x.UnitPrice===150));
  a.actualMinutes=0;
  a.invoiceHours=null;
  assert.throws(row,/Record time/);
  a.invoiceHours=0;
  assert.equal(row(),undefined);
  a.invoiceHours=1;
  job.JobPart[3].sellPrice=0;
  assert.throws(row,/saved hourly rate/);
});

test("older completed YV28SH keeps saved welding quantity alongside explicit Service Hours",()=>{
  const {job}=setup(false);
  job.status="COMPLETED";
  const source=[["Service Hours",0.5,100],["CHAIN.GAL.3mm",1,3.50],["100x75x2.5 Hinge",1,3.96],["Welding-Steel",0.25,125]];
  job.JobPart=source.map(([id,quantity,sellPrice])=>({id,quantity,sellPrice,Part:{manufacturingPartNumber:id,invoiceDisplay:id,myobAccountUID:id}}));
  job.billingReview.lines=Object.fromEntries(source.map(([id])=>[id,{approvedType:null,actualMinutes:0,invoiceHours:null,catalogueReviewed:true,catalogueType:id==="Welding-Steel"?"Other Repair":"Physical Part"}]));
  const v=invoiceReview(job);
  assert.deepEqual([v.subtotal,v.gst,v.total],[88.71,8.87,97.58]);
  assert.deepEqual(v.legacyTimeLines,["Welding-Steel"]);
  const welding=job.billingReview.lines["Welding-Steel"];
  welding.actualMinutes=30;
  assert.equal(invoiceReview(job).customerLines.at(-1).subtotal,62.5);
  welding.invoiceHours=0;
  assert.equal(invoiceReview(job).customerLines.length,3);
  welding.actualMinutes=0;welding.invoiceHours=null;
  job.status="IN_PROGRESS";
  assert.throws(()=>invoiceReview(job),/Record time/);
  job.status="COMPLETED";welding.approvedType="Other Repair";
  assert.throws(()=>invoiceReview(job),/Record time/);
});
