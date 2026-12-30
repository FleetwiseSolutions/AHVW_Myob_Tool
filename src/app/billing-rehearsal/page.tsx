import {notFound} from 'next/navigation';
export const dynamic = 'force-dynamic';
import InvoicePreview from '@/components/InvoicePreview';
import {prepareInvoice, invoiceClient, reviewToken, matchesToken, matchesInvoiceReceipt} from '@/lib/myobInvoice';
import type {Job} from '@/lib/features/jobs/jobsSlice';
export default async function BillingRehearsal() {
  if (process.env.VERCEL_ENV !== 'preview') notFound();
  const rows = [
    ['42AMB','Side direction LED light',1,18.50,'Physical Part',0.5,30],
    ['BSERVICE','B Service - trailer',1,320,'Fixed Charge Repair',3,135],
    ['HUB','Hub play endfloat service',1,35,'Fixed Charge Repair',0.25,15],
    ['WIRING','Electrical wiring repair',1,0,'Other Repair',0,45],
    ['ROOF','Repair roof support bar',1,0,'Other Repair',0,30],
    ['SP0011FA','Trailer air spring',4,165,'Physical Part',1,240],
  ] as const;
  const uid = (i:number) => '00000000-0000-4000-8000-' + String(i).padStart(12,'0');
  const job = {
    id:'fixture', customerId:'test', vehicleId:'test', Customer:{name:'Sample trailer customer'},
    Vehicle:{registration:'TEST01',type:'TIPPER'}, type:'B_SERVICE', dateOut:'2026-12-31',
    vehicleRegistration:'TEST01',
    JobPart: rows.map(([id,invoiceDisplay,quantity,sellPrice],i) => ({
      id,quantity,sellPrice,Part:{manufacturingPartNumber:id,invoiceDisplay,myobAccountUID:uid(i+1)}
    })),
    billingReview:{optionOne:true,rate:100,rateItem:uid(9),unallocatedMinutes:0,attemptNumber:null,
      lines:Object.fromEntries(rows.map(([id,,,,approvedType,standardPerUnit,actualMinutes]) =>
        [id,{approvedType,standardPerUnit,actualMinutes,invoiceHours:null}]))},
  } as Job;
  const client = {
    async list(path:string) {
      return path === 'Contact/Customer' ? [{UID:uid(10),CompanyName:'Sample trailer customer'}] :
        [{UID:uid(11),Code:'GST',Rate:10}];
    },
    async get(path:string) {
      const UID=path.split('/').at(-1);
      return {UID,Number:UID===uid(9) ? 'LABOUR' : 'ITEM-'+UID?.slice(-2),IsSold:true};
    },
  } as unknown as ReturnType<typeof invoiceClient>;
  const prepared = await prepareInvoice(job,'',client);
  const {billing,lines,customerLines,...summary} = prepared.review;
  const payload = {...prepared.payload,Number:'A261231120000'};
  const incorrectReceipt = {...payload,Number:'A261231120001'};
  if (!matchesInvoiceReceipt(payload,payload) || matchesInvoiceReceipt(incorrectReceipt,payload)) throw new Error('Recovery receipt mismatch');
  const revised = {...job,Customer:{...job.Customer,name:'Other customer'}};
  if (matchesToken(reviewToken('preview-only',revised,prepared), reviewToken('preview-only',job,prepared))) throw new Error('Stale review accepted');
  const approved = payload.Lines.filter(line => line.Type==='Transaction');
  if (approved.length!==8 || approved[1].Item.UID!==uid(9) || approved[7].Item.UID!==uid(9) ||
      approved.some(line => line.TaxCode.UID!==uid(11)) || summary.total!==1769.35) throw new Error('Invoice acceptance mismatch');
  return <main className="mx-auto max-w-5xl p-8"><h1 className="text-xl font-semibold">MYOB billing rehearsal</h1>
    <p>Mock MYOB company · Line order, GST, item mapping, stale review and receipt verification passed.</p>
    <InvoicePreview preview={{...summary,token:'preview-only',jobId:'fixture',invoiceComment:'',customer:billing.customerName,
      date:billing.jobDate,purchaseOrder:payload.CustomerPurchaseOrderNumber,notes:[],
      lines:lines.map(line=>({...line,itemNumber:prepared.items.get(line.item)})),customerLines}} />
  </main>;
}
