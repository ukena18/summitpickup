import {randomUUID} from "node:crypto";
import {originalPolicies} from "./default-policies.mjs";

const key="policies/current";
export async function currentPolicies(read){
  return (await read(key,null))||originalPolicies;
}
function validate(rules){
  if(!Array.isArray(rules)||!rules.length||rules.length>40)return null;
  const clean=[];
  for(const rule of rules){
    const row={};
    for(const lang of ["en","es","de"]){
      const value=rule?.[lang];
      if(lang!=="en" && !value)continue;
      if(typeof value?.title!=="string" || typeof value.body!=="string")return null;
      const title=value.title.trim(),body=value.body.trim();
      if(!title||!body||title.length>120||body.length>2000)return null;
      row[lang]={title,body};
    }
    clean.push(row);
  }
  return clean;
}
export async function policies(body,{admin,read,save,claimSplit,json,now,recordEvent}){
  if(body.action==="getPolicies"){
    const current=await currentPolicies(read);
    if(!body.version || body.version===current.version)return json(current);
    if(body.version===originalPolicies.version)return json(originalPolicies);
    const old=/^rules-[0-9a-f-]{36}$/.test(body.version)?await read("policies/history/"+body.version,null):null;
    return old?json(old):json({error:"Policy version unavailable."},404);
  }
  if(!admin)return json({error:"Incorrect admin password."},403);
  const previous=await read(key,null);
  const current=previous||originalPolicies;
  const conflict=()=>json({error:"Policies changed. Reload before editing again."},409);
  if(body.version!==current.version)return conflict();
  const rules=validate(body.rules);
  if(!rules)return json({error:"Enter a title and description for each rule."},400);
  if(JSON.stringify(current.rules)===JSON.stringify(rules))return json(current);
  const next={version:"rules-"+randomUUID(),published:new Date(now()).toISOString(),rules};
  if(previous)await save("policies/history/"+previous.version,previous);
  if(claimSplit){
    if(!await claimSplit(key,previous,next))return conflict();
  }else await save(key,next);
  await recordEvent("Player policies updated","organizer",{version:next.version});
  return json(next);
}
