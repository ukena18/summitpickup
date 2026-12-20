import {randomUUID} from "node:crypto";

const text = (s,max) => typeof s==="string" && s.length<=max &&
  !/[\x00-\x1f\x7f]/.test(s) ? s.trim() : null;
const date = s => typeof s==="string" && /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s);

export async function contributions(body,{save,all,json,now}) {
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
