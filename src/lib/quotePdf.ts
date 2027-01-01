import type {Quote} from "./workshopQuote";

// Single-byte Helvetica with WinAnsi encoding. Lengths and xref offsets use bytes.
export function quotePdf(q:Quote) {
  const d=q.document, money=(n:number)=>"$"+n.toFixed(2);
  const pages:string[]=[];
  let content="",y=0;
  function write(x:number,at:number,value:string,size=10,bold=false,colour="0.08 0.19 0.29"){
    const text=value.replace(/[–—]/g,"-").replace(/[‘’]/g,"'").replace(/[“”]/g,'"')
      .replace(/[^\x20-\x7e\xa0-\xff]/g,"?").replace(/[\\()]/g,"\\$&");
    content+=colour+" rg BT /"+(bold?"B":"F")+" "+size+" Tf "+x+" "+at+" Td ("+text+") Tj ET\n";
  }
  function finish(){
    write(36,28,"AHVW Pty Ltd   /   Quote Q"+q.id+"   /   Page "+(pages.length+1),9);
    write(390,28,"Quotation only - not a tax invoice",9,true);
    pages.push(content);content="";
  }
  function start(){
    content+="0.05 0.20 0.32 rg 0 752 595 90 re f\n";
    write(35,802,"AHVW Pty Ltd",21,true,"1 1 1");
    write(35,776,"15 Patullos Lane, Somerton VIC   |   ABN 36 657 697 302",10,false,"1 1 1");
    write(400,802,"QUOTE  Q"+q.id,17,true,"1 1 1");
    write(400,776,q.date+"    /    Version "+q.version,10,false,"1 1 1");
    write(36,734,"Phone 0423 702 215",10);y=712;
  }
  function space(n:number){if(y-n<54){finish();start();}}
  function para(value:string,width=82,bold=false) {
    for(const raw of value.split(/\r?\n/)){
      let rest=raw.trim();
      while(rest){
        const n=rest.length<=width ? rest.length : rest.lastIndexOf(" ",width)>0 ? rest.lastIndexOf(" ",width) : width;
        space(15);write(36,y,rest.slice(0,n),10,bold);y-=15;rest=rest.slice(n).trim();
      }
    }
  }
  start();para(d.customer,68,true);para(d.registration+" - "+d.job,75,true);y-=6;
  d.notes.forEach(n=>para(n));y-=10;
  function header(){
    content+="0.90 0.95 0.98 rg 32 "+(y-7)+" 531 23 re f\n";
    write(36,y,"Description",10,true);write(322,y,"Qty",10,true);write(382,y,"Unit ex GST",10,true);write(480,y,"Total ex GST",10,true);y-=25;
  }
  space(54);header();
  for(const line of d.lines){
    if(y<95){finish();start();header();}
    write(322,y,String(line.quantity),9);write(382,y,money(line.price),9);write(480,y,money(line.subtotal),9);
    para(line.description,40);y-=10;
  }
  space(120);y-=6;
  for(const [label,amount] of [["Subtotal",d.subtotal],["GST (10%)",d.gst],["Total AUD incl. GST",d.total]] as const){
    write(324,y,label,11,true);write(468,y,money(amount),11,true);y-=19;
  }
  y-=12;para("Please provide your purchase order number and quote reference when approving this work.");
  finish();
  const objects=["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Count "+pages.length+" /Kids ["+pages.map((_,i)=>(5+i*2)+" 0 R").join(" ")+"] >>",
    ...["Helvetica","Helvetica-Bold"].map(f=>"<< /Type /Font /Subtype /Type1 /BaseFont /"+f+" /Encoding /WinAnsiEncoding >>")];
  pages.forEach((body,i)=>objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F 3 0 R /B 4 0 R >> >> /Contents "+(6+i*2)+" 0 R >>",
    "<< /Length "+body.length+" >>\nstream\n"+body+"endstream"));
  let file="%PDF-1.4\n",xref="xref\n0 "+(objects.length+1)+"\n0000000000 65535 f \n";
  objects.forEach((o,i)=>{xref+=String(file.length).padStart(10,"0")+" 00000 n \n";file+=(i+1)+" 0 obj\n"+o+"\nendobj\n";});
  return Buffer.from(file+xref+"trailer\n<< /Size "+(objects.length+1)+" /Root 1 0 R >>\nstartxref\n"+file.length+"\n%%EOF\n","latin1");
}
