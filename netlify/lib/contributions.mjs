import {randomUUID} from "node:crypto";

const text = (s,max) => typeof s==="string" && s.length<=max &&
  !/[\x00-\x1f\x7f]/.test(s) ? s.trim() : null;
const date = s => typeof s==="string" && /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s);

export async function contributions(body,ctx) {
  const {save,all,json,now}=ctx;
  if(body.action.startsWith("admin") && body.action.endsWith("Receipt"))return receipt(body,ctx);
  if(body.action==="adminReceipts"){
    const records=await all("receipts/");
    return json({records:records.sort((a,b)=>b.created.localeCompare(a.created))});
  }
  if(body.action==="adminContributions"){
    const records=await all("contributions/");
    return json({records:records.sort((a,b)=>b.created.localeCompare(a.created))});
  }
  const {kind,start,end,units,rate}=body;
  const donor=text(body.donor,100), description=text(body.description,320);
  const evidence=text(body.evidence,220), basis=text(body.basis,160);
  const created=new Date(now());
  const today=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Denver"}).format(created);
  if(!["goods","services","volunteer"].includes(kind) || !donor || !description ||
      evidence===null || basis===null || !date(start) || !date(end) ||
      start>end || end>today || !Number.isSafeInteger(units) || units<1 || units>10000000 ||
      (kind==="goods" && units%100!==0))
    return json({error:"Check the contribution details and work dates."},400);
  if(rate!==null && (kind==="volunteer" || !Number.isSafeInteger(rate) ||
      rate<1 || rate>99999999 || !basis))
    return json({error:"Enter a positive estimate and explain its source, or leave the estimate blank."},400);
  // Quantity is stored in hundredths and USD rates in cents. No estimate is distinct from zero.
  const record={id:randomUUID(),created:created.toISOString(),kind,donor,description,start,end,
    evidence,units,rate,basis:rate===null?"":basis,total:rate===null?null:Math.round(units*rate/100)};
  await save("contributions/"+record.id,record);
  return json({record});
}

async function receipt(body,{read,save,json,now,claimSplit}){
  const created=new Date(now());
  const today=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Denver"}).format(created);
  const invalid=()=>json({error:"Check the receipt details, dates and amounts."},400);
  if(body.action==="adminPayReceipt"){
    if(!/^[a-f0-9-]{36}$/.test(body.id))return invalid();
    const key="receipts/"+body.id;
    const original=await read(key,null);
    if(original?.kind!=="expense" || original.paidOn)return json({error:"Refresh the receipt history."},409);
    const method=text(body.method,60);
    if(!method || !date(body.paidOn) || body.paidOn<original.date || body.paidOn>today)return invalid();
    const record={...original,paidOn:body.paidOn,method};
    if(claimSplit){
      if(!await claimSplit(key,original,record))return json({error:"Refresh the receipt history."},409);
    }else await save(key,record);
    return json({record});
  }
  const {kind,items}=body;
  const person=text(body.person,100),reference=text(body.reference??"",100);
  if(!["expense","donation","gift"].includes(kind) || !person || reference===null ||
     !date(body.date) || body.date>today || !Array.isArray(items) || !items.length || items.length>100)return invalid();
  const lines=[];
  let total=0;
  for(const item of items){
    const description=text(item?.description,150),qty=item?.qty,price=kind==="gift"?null:item?.price;
    if(!description || !Number.isInteger(qty) || qty<1 || qty>9999 ||
      (kind!=="gift" && (!Number.isSafeInteger(price)||price<1||price>99999999)))return invalid();
    const cents=price===null?null:qty*price;
    if(cents!==null)total+=cents;
    lines.push({description,qty,price,cents});
  }
  if(total>9999999999)return invalid();
  const record={id:randomUUID(),created:created.toISOString(),kind,date:body.date,person,reference,
    items:lines,total:kind==="gift"?null:total};
  await save("receipts/"+record.id,record);
  return json({record});
}
