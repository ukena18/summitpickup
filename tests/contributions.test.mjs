import test from "node:test";
import assert from "node:assert/strict";
import {createAPI} from "../netlify/lib/api-core.mjs";

test("private contribution history separates volunteer hours and estimates from invoices",async t=>{
  const old=process.env.SOCCER_ADMIN_SECRET;
  const adminSecret=process.env.SOCCER_ADMIN_SECRET="test-only";
  t.after(()=>{if(old===undefined)delete process.env.SOCCER_ADMIN_SECRET;else process.env.SOCCER_ADMIN_SECRET=old});
  const data=new Map();
  const handler=createAPI({
    now:()=>Date.parse("2026-12-20T15:00:00Z"),
    save:async(k,v)=>data.set(k,v),
    all:async prefix=>[...data].filter(([k])=>k.startsWith(prefix)).map(([,v])=>v)
  });
  const call=async body=>{
    const result=await handler({httpMethod:"POST",body:JSON.stringify(body)});
    return {status:result.statusCode,...JSON.parse(result.body)};
  };
  const work={action:"adminContributionSave",adminSecret,kind:"services",donor:"Test contributor",
    start:"2026-12-15",end:"2026-12-16",description:"Website development",units:1200,rate:null,basis:"",evidence:"Time log"};
  const history={action:"adminContributions",adminSecret};
  for(const req of [work,history])assert.equal((await call({...req,adminSecret:""})).status,403);
  const saved=await call({...work,total:5000});
  assert.equal(saved.record.total,null);
  assert.equal(saved.record.units,1200);
  assert.equal(saved.record.adminSecret,undefined);
  assert.equal((await call({...work,rate:2500,basis:"Example quote"})).record.total,30000);
  assert.equal((await call({...work,kind:"goods",units:300,rate:1200,basis:"Receipt"})).record.total,3600);
  assert.equal((await call({...work,kind:"volunteer",units:125})).record.total,null);
  for(const change of [{rate:4500},{kind:"volunteer",rate:1,basis:"Test"},{kind:"goods",units:125},
    {donor:" "},{units:0},{end:"2027-01-01"},{start:"2026-12-18"},{start:"2026-02-31"}]){
    assert.equal((await call({...work,...change})).status,400);
  }
  assert.equal((await call(history)).records.length,4);
  assert.ok(!JSON.stringify(await call({action:"list"})).includes(work.donor));
});
