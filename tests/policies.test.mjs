import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createAPI} from "../netlify/lib/api-core.mjs";

test("only admin publishes rules, prior terms remain readable and stale signups are rejected",async t=>{
  const previous=process.env.SOCCER_ADMIN_SECRET;
  const adminSecret=process.env.SOCCER_ADMIN_SECRET=randomUUID();
  t.after(()=>{if(previous===undefined)delete process.env.SOCCER_ADMIN_SECRET;else process.env.SOCCER_ADMIN_SECRET=previous});
  const store=new Map();
  const handler=createAPI({
    read:async(k,f)=>structuredClone(store.get(k)??f),save:async(k,v)=>store.set(k,structuredClone(v)),
    all:async prefix=>[...store].filter(([k])=>k.startsWith(prefix)).map(([,v])=>structuredClone(v)),
    claimSplit:async(k,old,next)=>{
      if(JSON.stringify(store.get(k)??null)!==JSON.stringify(old))return false;
      store.set(k,structuredClone(next));return true;
    }
  });
  async function call(action,data={}){
    const r=await handler({httpMethod:"POST",body:JSON.stringify({action,...data})});
    return {code:r.statusCode,...JSON.parse(r.body)};
  }
  await call("create",{adminSecret,date:"2099-02-02",start:"19:00",end:"21:00",capacity:14,location:"Field"});
  const {version,rules}=await call("getPolicies");
  assert.equal(version,"player-v2");
  assert.equal(rules.length,9);
  const player={sessionId:(await call("list")).sessions[0].id,playerId:randomUUID(),playerSecret:randomUUID(),phone:"9705550100",name:"Test Player"};
  const publish=data=>call("adminPublishPolicies",{version,rules,...data});
  rules[2]={en:{title:"No alcohol",body:"Keep alcohol off the field."}};
  assert.equal((await publish({})).code,403);
  assert.equal((await publish({adminSecret,rules:[]})).code,400);
  const changed=await publish({adminSecret});
  assert.equal(changed.code,200);
  assert.equal((await call("list")).policyVersion,changed.version);
  assert.equal((await call("register",{...player,policyVersion:version})).code,409);
  assert.ok((await call("register",{...player,policyVersion:changed.version})).ok);
  assert.equal((await publish({adminSecret})).code,409);
  const later=await publish({adminSecret,version:changed.version,rules:rules.slice(1)});
  assert.notEqual(later.version,changed.version);
  assert.deepEqual((await call("getPolicies",{version:changed.version})).rules,rules);
  assert.equal(store.get("registrations/"+player.sessionId+"/"+player.playerId).policyVersion,changed.version);
  const roster=await call("adminRoster",{adminSecret,sessionId:player.sessionId});
  assert.equal(roster.players[0].policyVersion,changed.version);
  assert.ok(Date.parse(roster.players[0].policyAcceptedAt));
  assert.equal((await call("list")).sessions[0].confirmed[0].policyAcceptedAt,undefined);
  assert.equal((await call("getPolicies",{version})).rules[2].en.title,"No alcohol.");
});
