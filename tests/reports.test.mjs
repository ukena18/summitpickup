import assert from "node:assert/strict";
import test from "node:test";
import {gunzipSync} from "node:zlib";
import {snapshot,backupStatus} from "../netlify/lib/backups.mjs";
import {createAPI} from "../netlify/lib/api-core.mjs";

function store() {
  const data=new Map();
  return {data,async *list({prefix}) {
    for(const [key,entry] of data)if(key.startsWith(prefix))yield {blobs:[{key,etag:entry.etag}]};
  },async get(k){return data.get(k)?.value},async set(k,value){data.set(k,{value})},async delete(k){data.delete(k)}};
}
test("nightly and manual snapshots are independent, verified, complete and bounded",async()=>{
  const live=store(),vault=store();
  live.data.set("sessions/1",{etag:"1",value:{location:"A"}});
  live.data.set("registrations/1/a",{etag:"2",value:{attended:true}});
  for(let i=1;i<=31;i++)await snapshot(live,vault,"daily",new Date(Date.UTC(2026,0,i,9)));
  assert.equal(vault.data.size,30);
  live.data.set("sessions/1",{etag:"3",value:{location:"B"}});
  await snapshot(live,vault,"manual",new Date("2026-02-01T12:00:00Z"));
  await snapshot(live,vault,"manual",new Date("2026-02-01T13:00:00Z"));
  const status=await backupStatus(vault);
  assert.deepEqual(status,{count:31,latest:"2026-02-01T13:00:00.000Z",daily:"2026-01-31T09:00:00.000Z"});
  const key=[...vault.data.keys()].find(k=>k.includes("-manual-"));
  const copy=JSON.parse(gunzipSync(new Uint8Array(await vault.get(key))));
  assert.deepEqual(copy.records.map(r=>r.value),[{location:"B"},{attended:true}]);
  const broken={...vault,set:(k)=>vault.set(k,new ArrayBuffer(0))};
  await assert.rejects(snapshot(live,broken),/verification/);
  assert.deepEqual(await backupStatus(vault),status);
  await assert.rejects(snapshot(store(),vault),/No source/);
  assert.deepEqual(await backupStatus(vault),status);
});
test("reports require admin access and restrict attendance to completed confirmed rosters",async t=>{
  const previous=process.env.SOCCER_ADMIN_SECRET;
  const adminSecret=process.env.SOCCER_ADMIN_SECRET="test-reports";
  t.after(()=>{if(previous===undefined)delete process.env.SOCCER_ADMIN_SECRET;else process.env.SOCCER_ADMIN_SECRET=previous});
  const game={id:"a",date:"2026-01-01",start:"18:00",end:"20:00",status:"open",location:"Gym"};
  const p={name:"A",phone:"private",status:"confirmed",createdAt:"2025",secretHash:"private"};
  const data={"sessions/":[game,{...game,status:"cancelled",id:"b"},{...game,id:"c",date:"2099-01-01"}],
    "registrations/a/":[p,{...p,noShow:true,attended:false},{...p,substitute:true,attended:true},{...p,status:"waitlist"},{...p,status:"removed"}]};
  const api=createAPI({now:()=>Date.parse("2026-02-01"),all:async k=>data[k],
    backupService:()=>({status:async()=>({count:4}),run:async kind=>({kind})})});
  const request=(action,fields={})=>api({httpMethod:"POST",body:JSON.stringify({action,...fields})});
  for(const action of ["adminAttendanceReport","adminBackupNow","adminBackupStatus"])
    assert.equal((await request(action)).statusCode,403);
  assert.equal(JSON.parse((await request("adminBackupNow",{adminSecret})).body).kind,"manual");
  const report=async f=>request("adminAttendanceReport",{adminSecret,...f});
  const result=await report({from:game.date,to:game.date});
  assert.ok(!result.body.includes("private"));
  assert.deepEqual(JSON.parse(result.body).rows.map(r=>r.slice(-2)),[["regular","Unmarked"],["regular","No-show"],["substitute","Attended"]]);
  assert.equal(JSON.parse((await report()).body).rows.length,3);
  assert.deepEqual(JSON.parse((await report({from:"2026-01-02"})).body).rows,[]);
  assert.equal((await report({from:"2026-02-31"})).statusCode,400);
});
