import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {stripTypeScriptTypes} from "node:module";
import * as issued from "../src/lib/issuedInvoice.ts";
import * as policy from "../src/lib/ahvwInvoicePolicy.ts";

const uid="abcdef12-1234-1234-1234-123456789012";
const job={historical:true,id:"job",invoiceId:"A001",status:"INVOICED",customerName:"Test"};
const receipt={UID:uid,Number:"A001",Customer:{UID:uid,Name:"Test"},TotalAmount:421.30,BalanceDueAmount:421.30,Lines:[]};
const source=stripTypeScriptTypes(readFileSync(new URL("../src/app/api/myob/issued-invoice/route.ts",import.meta.url),"utf8"))
  .replace(/^import .*$/gm,"").replaceAll("export ","");
async function mocks() {
  const calls=[];
  const options={email:"invoice@example.invalid",status:"INVOICED",auth:true,origin:true};
  const client={
    list:async()=>[receipt],
    get:async path=>path.startsWith("Contact") ? {UID:uid,Addresses:[{Email:options.email}]} : receipt,
    post:async (path,data)=>{calls.push({path,data});return {ok:true}},
  };
  const adapters={...issued,...policy,verifiedAdmin:()=>options.auth,ADMIN_COOKIE:"cookie",
    cookies:()=>({get:()=>({value:"secret"})}),managementPreviewJob:()=>({...job,status:options.status}),
    invoiceClient:()=>client,sameOrigin:()=>options.origin,MYOB_FORM_TEMPLATE:"Test",
    matchesToken:(a,b)=>a===b,process:{env:{AHVW_MYOB_WRITE_ENABLED:"true"}},
    fetchInvoicePdf:()=>Buffer.from("%PDF-mock"),rejected:(status)=>({status})};
  const routes=Function(...Object.keys(adapters),source+";return {GET,POST}")(...Object.values(adapters));
  const expires=Date.now()+60000;
  const invoice=await issued.issuedInvoice(job,client);
  const approval=issued.approvalFor("secret",job.id,invoice,options.email,expires);
  return {options,calls,client,invoice,
    get:(params="")=>routes.GET({url:"https://example.invalid/?job=job&number=A001"+params}),
    post:(overrides={})=>routes.POST({json:()=>({jobId:"job",expires,approval,confirm:true,...overrides})})};
}
test("MYOB balances distinguish missing data, credits, partial and settled",()=>{
  assert.deepEqual(issued.payment("421.30","300.10"),{label:"Part paid",applied:121.2,balance:300.1});
  assert.equal(issued.payment(421.30,421.30).label,"Unpaid");
  assert.equal(issued.payment(421.30,0).label,"Settled");
  assert.equal(issued.payment(421.30,null).applied,null);
  assert.equal(issued.payment(-10,-10).label,"Credit");
});
test("reject ambiguous, mismatched or inactive records",async()=>{
  const {client,invoice}=await mocks();
  assert.equal(await issued.issuedInvoice({...job,customerName:"Wrong"},client),null);
  assert.equal(await issued.issuedInvoice(job,{...client,list:()=>[receipt,receipt]}),null);
  assert.equal(await issued.recipientFor(invoice,{...client,get:()=>({UID:uid,IsActive:false})}),null);
});
test("view and download set distinct dispositions without sending",async()=>{
  const {get,calls,options}=await mocks();
  assert.match((await get()).headers.get("content-disposition"),/^inline/);
  assert.match((await get("&download=1")).headers.get("content-disposition"),/^attachment/);
  options.status="IN_PROGRESS";
  assert.equal((await get()).status,409);
  assert.equal(calls.length,0);
});
test("email requires origin, admin, confirmation, fresh recipient and approval",async()=>{
  const {post,options,calls}=await mocks();
  for(const override of [{confirm:false},{expires:1},{approval:"bad"}])assert.equal((await post(override)).status,409);
  options.origin=false;assert.equal((await post()).status,403);
  options.origin=true;options.auth=false;assert.equal((await post()).status,401);
  options.auth=true;options.email="other@example.invalid";assert.equal((await post()).status,409);
  options.email="";assert.equal((await post()).status,409);
  assert.equal(calls.length,0);
});
test("confirmed mock email targets the server-side recipient only",async()=>{
  const {post,calls}=await mocks();
  assert.equal((await post({email:"wrong@example.invalid"})).status,200);
  assert.equal(calls.length,1);
  assert.equal(calls[0].path,"Sale/Invoice/Item/"+uid+"/Email");
  assert.equal(calls[0].data.To[0].Email,"invoice@example.invalid");
});
