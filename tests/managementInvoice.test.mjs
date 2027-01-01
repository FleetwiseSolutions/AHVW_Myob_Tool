import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {stripTypeScriptTypes} from "node:module";
import {canSubmit,managementToken} from "../src/lib/managementInvoice.ts";
import * as policy from "../src/lib/ahvwInvoicePolicy.ts";

// Exercise the actual handler with isolated DB, email and MYOB adapters.
const source = stripTypeScriptTypes(readFileSync(new URL("../src/app/api/myob/create-invoice/route.ts",import.meta.url),"utf8"))
  .replace(/^import .*$/gm,"").replaceAll("export ","");
function scenario(status, options={}) {
  const job={status,id:"test",dateOut:"2027-01-01"};
  const counts={writes:0,saved:0,claims:0};
  const expires=Date.now()+60000;
  const body={jobId:"test",management:true,confirmStatus:status,expires,
    token:managementToken("key","review",expires),invoiceComment:"",sendEmail:false,sendPdfEmail:false};
  let attempt;
  const adapters={
    quoteHistory:async()=>[],applyQuote:()=>true,...policy,canSubmit,managementToken,process:{env:{AHVW_MYOB_WRITE_ENABLED:"true"}},
    sameOrigin:()=>true,verifiedAdmin:()=>true,ADMIN_COOKIE:"cookie",cookies:()=>({get:()=>({value:"key"})}),
    rejected:(status,error)=>({status,error}),NextResponse:{json:(data)=>data},
    invoiceClient:()=>({
      post:async()=>{counts.writes++;if(options.timeout)throw Error();return {ok:true,headers:{get:()=>"/abc"}}},
      get:()=>({}),list:()=>[{UID:"abc",Number:attempt.number}],
    }),
    getInvoiceAttempt:()=>attempt,preflightInvoice:()=>true,
    managementPreviewJob:()=>job,getInvoiceJob:()=>job,
    prepareInvoice:()=>({payload:{}}),reviewToken:()=>"review",matchesToken:(a,b)=>a===b,
    claimInvoice:(_,payload)=>{counts.claims++;attempt={number:payload.Number,payload};return {state:options.stale?"stale":"claimed"}},
    matchesInvoiceReceipt:()=>!options.mismatch,completeInvoice:()=>{counts.saved++;return true},
  };
  const post=Function(...Object.keys(adapters),source+";return POST")(...Object.values(adapters));
  return {counts,send:(overrides={})=>post({json:()=>({...body,...overrides})})};
}
for(const status of ["IN_PROGRESS","CASH","COMPLETED"]) test(status+" saves once after receipt",async()=>{
  const {send,counts}=scenario(status);
  assert.ok((await send()).jobSaved);
  assert.ok((await send()).reviewRequired);
  assert.deepEqual(counts,{claims:1,writes:1,saved:1});
});
test("blocks non-billable states, expired, changed and email requests",async()=>{
  for(const status of ["CLOSED","BOOKED","INVOICED","UNKNOWN"]) assert.equal((await scenario(status).send()).status,409);
  for(const params of [{token:"other"},{expires:1},{sendEmail:true},{confirmStatus:"CASH"}]){
    const {send,counts}=scenario("IN_PROGRESS");
    assert.equal((await send(params)).status,409);
    assert.equal(counts.claims,0);
  }
  assert.ok(!canSubmit({status:"IN_PROGRESS",dateOut:null}));
  assert.ok(!canSubmit({status:"COMPLETED",dateOut:"2027-01-01",invoiceId:"A123"}));
});
test("stale claim cannot post",async()=>{
  const {send,counts}=scenario("IN_PROGRESS",{stale:true});
  assert.equal((await send()).status,409);
  assert.equal(counts.writes,0);
});
test("timeout and recovery never repost",async()=>{
  const {send,counts}=scenario("IN_PROGRESS",{timeout:true});
  assert.ok((await send()).reviewRequired);
  assert.equal(counts.saved,0);
  assert.ok((await send({recover:true})).recovered);
  assert.equal(counts.writes,1);
});
test("unmatched receipt cannot mark job invoiced",async()=>{
  const {send,counts}=scenario("IN_PROGRESS",{mismatch:true});
  assert.ok((await send()).reviewRequired);
  assert.ok((await send({recover:true})).reviewRequired);
  assert.equal(counts.saved,0);
});
