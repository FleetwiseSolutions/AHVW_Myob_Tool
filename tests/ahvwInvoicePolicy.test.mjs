import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writesEnabled, isEligible, isExactReceipt, validJobId, validInvoiceNumber } from '../src/lib/ahvwInvoicePolicy.ts';
test('live writes default off',()=>{for(const v of [undefined,'','false','TRUE','1'])assert.equal(writesEnabled(v),false);assert.equal(writesEnabled('true'),true)});
test('only uninvoiced completed and cash eligible',()=>{for(const status of ['COMPLETED','CASH']){assert.equal(isEligible({id:'J',status,invoiceId:null}),true);assert.equal(isEligible({id:'J',status,invoiceId:'A123'}),false)}for(const status of ['IN_PROGRESS','INVOICED','CLOSED','NEW_JOB'])assert.equal(isEligible({id:'J',status,invoiceId:null}),false);assert.equal(isEligible(undefined),false)});
test('exact replay only',()=>{assert.equal(isExactReceipt({id:'J',status:'INVOICED',invoiceId:'A123'},'A123'),true);assert.equal(isExactReceipt({id:'J',status:'INVOICED',invoiceId:'A124'},'A123'),false);assert.equal(isExactReceipt({id:'J',status:'COMPLETED',invoiceId:'A123'},'A123'),false)});
test('validate job ID',()=>{assert.equal(validJobId('J'),true);for(const id of [null,0,'',' J','J '.repeat(100)])assert.equal(validJobId(id),false)});
test('invoice number contract matches existing timestamp generation',()=>{const n=`A${new Date('2026-12-05T11:00:00Z').toISOString().slice(2,19).replace(/[-T:]/g,'')}`;assert.equal(validInvoiceNumber(n),true);for(const v of ['A123','arbitrary',null])assert.equal(validInvoiceNumber(v),false)});
