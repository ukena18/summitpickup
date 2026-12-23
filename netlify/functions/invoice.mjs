import { readFile } from "node:fs/promises";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { organizerAuthorized } from "../lib/api-core.mjs";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const headers = { "Cache-Control": "no-store" };
const error = (message, status = 400) => Response.json({ error: message }, { status, headers });
const validText = (value, limit) => typeof value === "string" && value.trim() &&
  value.length <= limit && !/[\x00-\x1f\x7f]/.test(value);

export default async function invoice(request) {
  if (request.method !== "POST") return error("Use POST.", 405);
  const body = await request.json().catch(() => null);
  if (!body || !organizerAuthorized(body)) return error("Please sign in as an admin.", 403);
  if(body.receiptId){
    if(!/^[a-f0-9-]{36}$/.test(body.receiptId))return error("Invalid record.");
    const {repository}=await import("../lib/repository.js");
    const saved=await repository().read("receipts/"+body.receiptId,null);
    if(!saved)return error("Record not found.",404);
    return receiptPDF(saved);
  }
  if (body.contributionId) {
    if (!/^[a-f0-9-]{36}$/.test(body.contributionId)) return error("Invalid record.");
    const {repository} = await import("../lib/repository.js");
    const record = await repository().read("contributions/"+body.contributionId,null);
    if (!record) return error("Record not found.",404);
    return render({},record);
  }
  const { recipient, number, date, items } = body;
  if (!validText(recipient, 100) || !validText(number, 32) || !/^[A-Za-z0-9_-]+$/.test(number))
    return error("Check the recipient and invoice number.");
  if (!validText(date, 10) || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date)
    return error("Enter a valid invoice date.");
  if (!Array.isArray(items) || !items.length || items.length > 100 ||
      items.some(item => !validText(item?.description, 150) || !Number.isSafeInteger(item.cents) ||
        item.cents < 0 || item.cents > 99999999))
    return error("Check each description and cost. Include up to 100 items.");
  const total = items.reduce((sum, item) => sum + item.cents, 0);
  if (!total) return error("Enter a total greater than zero.");
  return render({ recipient,number,date,items,total });
}

export function receiptPDF(receipt){
  return render({...receipt,recipient:receipt.person,number:"SPF-"+receipt.id.slice(0,8).toUpperCase(),receipt});
}

async function render({ recipient,number,date,items,total,receipt },record) {
  try {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const logo = await doc.embedPng(await readFile("public/branding/summit-footy.png"));
    const ink = rgb(.07,.15,.2), accent = rgb(.61,.29,.09), muted = rgb(.32,.37,.4);
    const white = rgb(1,1,1);
    const expense=receipt?.kind==="expense", gift=receipt?.kind==="gift";
    const title=!receipt?"Invoice":expense?(receipt.paidOn?"Reimbursement receipt":"Reimbursement due"):
      gift?"In-kind acknowledgment":"Donation receipt";
    if (!record) doc.setTitle("Summit Pickup Footy – "+title+" "+number);
    let page, y;
    function text(value, x, top, size=11, face=font, color=ink, right=false) {
      if (right) x -= face.widthOfTextAtSize(value, size);
      page.drawText(value, { x, y:792-top, font:face, size, color });
    }
    function wrap(value, face, size, width) {
      const lines = [];
      let line = "";
      for (const char of value.trim().replace(/\s+/g," ")) {
        if (face.widthOfTextAtSize(line + char, size) > width) {
          const space = line.lastIndexOf(" ");
          lines.push(space > 0 ? line.slice(0,space) : line);
          line = space > 0 ? line.slice(space+1) : "";
        }
        line += char;
      }
      lines.push(line);
      return lines;
    }
    function beginPage() {
      page = doc.addPage([612,792]);
      // The centered mark fills about 83% of the transparent square.
      const size = 172;
      page.drawImage(logo,{x:31,y:792-72-size/2,width:size,height:size});
      text(title.toUpperCase(),566,66,receipt?19:28,bold,ink,true);
      text(number,566,87,11,bold,accent,true);
      text((!receipt?"Issued ":expense?"Expense date ":"Received ") + date,566,106,10,font,muted,true);
      text("Summit Pickup Footy",46,129,15,bold);
      text("Frisco, Colorado",46,146,10,font,muted);
      text(!receipt?"BILL TO":expense?(receipt.paidOn?"REIMBURSED TO":"OWED TO"):"RECEIVED FROM",46,182,10,bold,accent);
      y=203;
      for (const line of wrap(recipient,bold,14,516)) {
        text(line,46,y,14,bold);
        y+=18;
      }
      y+=10;
      if(receipt?.reference){
        for(const line of wrap("Reference · "+receipt.reference,font,10,516)){text(line,46,y,10,font,muted);y+=14}
      }
      if(expense){
        const status=receipt.paidOn?"Paid in full on "+receipt.paidOn+" via "+receipt.method:"Outstanding reimbursement. Payment has not been recorded.";
        for(const line of wrap(status,bold,10,516)){text(line,46,y,10,bold,accent);y+=14}
      }
      page.drawRectangle({x:46,y:792-y-32,width:520,height:32,color:ink});
      text("DESCRIPTION",58,y+20,10,bold,white);
      if(receipt)text("QTY",gift?554:340,y+20,10,bold,white,true);
      if(receipt && !gift)text("UNIT (USD)",433,y+20,10,bold,white,true);
      if(!gift)text(receipt?"AMOUNT (USD)":"COST (USD)",554,y+20,10,bold,white,true);
      y+=55;
    }
    if(record){
      const r=record, goods=r.kind==="goods", volunteer=r.kind==="volunteer";
      const title=volunteer?"VOLUNTEER HOURS":goods?"IN-KIND GOODS":"IN-KIND SERVICES";
      const reference=r.id.slice(0,8).toUpperCase();
      doc.setTitle("Summit Pickup Footy - "+title+" "+reference);
      page=doc.addPage([612,792]);
      page.drawImage(logo,{x:31,y:638,width:172,height:172});
      text(title,566,60,22,bold,ink,true);
      text("Contribution record    /    "+reference,566,81,11,bold,accent,true);
      text("Recorded "+r.created.slice(0,10)+" UTC",566,100,10,font,muted,true);
      text("Summit Pickup Footy   /   Frisco, Colorado",46,136,12,bold);
      y=162;
      function field(label,value){
        text(label,46,y,9,bold,accent);
        y+=16;
        for(const line of wrap(value,font,10,514)){text(line,46,y,10);y+=12}
        y+=7;
      }
      field("CONTRIBUTOR",r.donor);
      field(goods?"DATE RECEIVED":"SERVICE PERIOD",r.start===r.end?r.start:r.start+" to "+r.end);
      field(goods?"GOODS RECEIVED":"WORK PERFORMED",r.description);
      page.drawRectangle({x:46,y:792-y-52,width:520,height:52,color:ink});
      const metric=(label,value,x)=>{
        text(label,x,y+17,9,bold,white);
        text(value,x,y+38,12,bold,white);
      };
      metric(goods?"QUANTITY":"HOURS",String(r.units/100),58);
      if(!volunteer){
        metric(goods?"EST. UNIT VALUE":"EST. HOURLY RATE",r.rate===null?"Unspecified":money.format(r.rate/100),165);
        metric("EST. VALUE",r.total===null?"Unspecified":money.format(r.total/100),310);
      }
      metric("AMOUNT DUE","$0.00",469);
      y+=76;
      if(r.basis)field("ESTIMATE SOURCE",r.basis);
      field("SUPPORTING RECORDS",r.evidence || "No reference provided");
      text("For internal records. No payment requested. This record does not establish grant eligibility.",46,644,10,font,muted);
      for(const x of [46,316]){
        page.drawLine({start:{x,y:98},end:{x:x+245,y:98},color:muted,thickness:.7});
        text(x===46?"Contributor signature and date":"Organization reviewer signature and date",x,710,10,font,muted);
      }
      text("Record ID   "+r.id,46,752,9,font,muted);
      return new Response(await doc.save(),{headers:{...headers,"Content-Type":"application/pdf",
        "Content-Disposition":'attachment; filename="Contribution-'+reference+'.pdf"'}});
    }
    beginPage();
    for (const item of items) {
      const lines=wrap(item.description,font,11,receipt?(gift?420:235):368);
      const height=lines.length*15+20;
      if (y+height>692) beginPage();
      if(receipt)text(String(item.qty),gift?554:340,y,11,font,ink,true);
      if(receipt && !gift)text(money.format(item.price/100),433,y,11,font,ink,true);
      if(!gift)text(money.format(item.cents/100),554,y,11,font,ink,true);
      for (const line of lines) {
        text(line,58,y);
        y+=15;
      }
      page.drawLine({start:{x:46,y:792-y+2},end:{x:566,y:792-y+2},color:rgb(.84,.86,.87),thickness:.6});
      y+=20;
    }
    if(gift)text("Thank you for the goods or services listed above.",46,y+10,12,bold,accent);
    else {
      text(!receipt?"Total due":expense?(receipt.paidOn?"Total paid":"Amount owed"):"Total received",receipt?200:321,y+10,14,bold);
      text(money.format(total/100),554,y+10,17,bold,accent,true);
    }
    for (const [index,sheet] of doc.getPages().entries()) {
      page=sheet;
      text("Summit Pickup Footy",46,754,9,font,muted);
      text("Page "+(index+1)+" of "+doc.getPageCount(),566,754,9,font,muted,true);
    }
    return new Response(await doc.save(), { headers: {
      ...headers, "Content-Type":"application/pdf",
      "Content-Disposition":'attachment; filename="'+title.replaceAll(" ","-")+'-'+number+'.pdf"'
    }});
  } catch (failure) {
    if (failure.message?.includes("cannot encode"))
      return error("Please use Latin letters and standard punctuation in the invoice.");
    return error("Unable to create the PDF. Please try again.",500);
  }
}
