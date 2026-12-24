import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createAPI} from "../netlify/lib/api-core.mjs";
import {normalizePhone} from "../netlify/lib/profiles.mjs";

const user={phone:"9705550101",name:"Alex Sample",pin:"0031"};
const creds=({identity})=>({playerId:identity.id,playerSecret:identity.secret});
async function fixture(t){
  const old=process.env.SOCCER_ADMIN_SECRET,adminSecret=process.env.SOCCER_ADMIN_SECRET=randomUUID();
  t.after(()=>{if(old===undefined)delete process.env.SOCCER_ADMIN_SECRET;else process.env.SOCCER_ADMIN_SECRET=old});
  let instant=Date.parse("2030-02-01T16:00:00Z");
  const store=new Map(),repo={
    now:()=>instant,read:async(k,f)=>structuredClone(store.get(k)??f),
    save:async(k,v)=>store.set(k,structuredClone(v)),
    all:async prefix=>[...store].filter(([k])=>k.startsWith(prefix)).map(([,v])=>structuredClone(v)),
    claimSplit:async(k,previous,next)=>{
      if(JSON.stringify(store.get(k)??null)!==JSON.stringify(previous??null))return false;
      store.set(k,structuredClone(next));return true;
    }
  };
  const call=async(action,data={},requireProfile=true)=>{
    const r=await createAPI({...repo,requireProfile})({httpMethod:"POST",body:JSON.stringify({action,...data})});
    return {code:r.statusCode,...JSON.parse(r.body)};
  };
  await call("create",{adminSecret,date:"2030-02-02",start:"19:00",end:"21:00",capacity:14,location:"Field"});
  const sessionId=(await call("list")).sessions[0].id;
  const game={sessionId,policyVersion:"player-v2",phone:user.phone,name:user.name};
  return {store,call,game,adminSecret,advance:ms=>instant+=ms};
}

test("profile phone normalization and access from independent browsers",async t=>{
  for(const input of ["+1 970-555-0101","9705550101","1 (970) 555 0101"])assert.equal(normalizePhone(input),"+19705550101");
  assert.equal(normalizePhone("+49 151 12345678"),"+4915112345678");
  const {call,game,adminSecret,store}=await fixture(t);
  assert.equal((await call("playerSignup",{...user,pin:"123"})).code,400);
  const a=creds(await call("playerSignup",user));
  assert.equal((await call("playerSignup",{...user,phone:"+19705550101"})).code,409);
  assert.ok((await call("register",{...game,...a,phone:"9705550199"})).ok);
  const b=creds(await call("playerLogin",{phone:"+1 970 555 0101",pin:user.pin}));
  assert.notEqual(a.playerSecret,b.playerSecret);
  assert.equal((await call("list",b)).sessions[0].myStatus,"confirmed");
  assert.equal((await call("register",{...game,...b})).code,409);
  assert.equal((await call("cancel",{...game,...b,playerSecret:randomUUID()})).code,401);
  assert.equal((await call("adminProfiles")).code,403);
  assert.equal((await call("adminProfiles",{adminSecret})).players[0].phone,"+19705550101");
  assert.ok(!JSON.stringify(await call("list")).includes(user.phone));
  const p=store.get("profiles/"+a.playerId);
  assert.ok(!p.pin && !JSON.stringify(p).includes(a.playerSecret));
  assert.ok((await call("playerLogout",a)).ok);
  assert.equal((await call("list",a)).code,401);
  assert.ok((await call("cancel",{...game,...b})).ok);
  assert.ok((await call("register",{...game,...b})).ok);
});

test("older games require original browser proof or admin setup and survive PIN resets",async t=>{
  const {call,game,adminSecret}=await fixture(t);
  const legacy={playerId:randomUUID(),playerSecret:randomUUID()};
  assert.equal((await call("register",{...game,...legacy})).code,403);
  assert.ok((await call("register",{...game,...legacy},false)).ok);
  assert.equal((await call("playerSignup",user)).code,409);
  const a=creds(await call("playerSignup",{...user,...legacy}));
  assert.equal((await call("list",a)).sessions[0].myStatus,"confirmed");
  assert.equal((await call("cancel",{...game,...legacy})).code,403);
  const next={phone:"+19705550101",pin:"2500"};
  assert.equal((await call("adminResetPin",next)).code,403);
  assert.ok((await call("adminResetPin",{...next,adminSecret})).ok);
  assert.equal((await call("cancel",{...game,...a})).code,401);
  assert.equal((await call("playerLogin",user)).code,403);
  const b=creds(await call("playerLogin",next));
  assert.ok((await call("cancel",{...game,...b})).ok);
  const phone="9705550121";
  assert.ok((await call("register",{...game,phone,playerId:randomUUID(),playerSecret:randomUUID()},false)).ok);
  assert.ok((await call("adminResetPin",{adminSecret,phone,pin:"9876"})).ok);
  const recovered=creds(await call("playerLogin",{phone,pin:"9876"}));
  assert.equal((await call("list",recovered)).sessions[0].myStatus,"confirmed");
});

test("a player can replace an admin-issued PIN without losing games or changing another profile",async t=>{
  const {call,game,adminSecret}=await fixture(t);
  const first=creds(await call("playerSignup",user));
  await call("register",{...game,...first});
  const other={...user,phone:"9705550111"};
  await call("playerSignup",other);
  const temporary={phone:user.phone,pin:"8723"};
  await call("adminResetPin",{adminSecret,...temporary});
  const current=creds(await call("playerLogin",temporary));
  const second=creds(await call("playerLogin",temporary));
  const change={...current,phone:other.phone,pin:temporary.pin,newPin:"0024"};
  const submit=extra=>call("playerChangePin",{...change,...extra});
  assert.equal((await submit(first)).code,401);
  assert.equal((await submit({pin:"9999"})).code,403);
  for(const newPin of ["123","12345","123a",1234,temporary.pin])
    assert.equal((await submit({newPin})).code,400);
  assert.ok((await submit()).ok);
  assert.equal((await call("list",current)).sessions[0].myStatus,"confirmed");
  assert.equal((await call("list",second)).code,401);
  assert.equal((await call("playerLogin",temporary)).code,403);
  assert.ok((await call("playerLogin",other)).identity);
  const again=creds(await call("playerLogin",{phone:"+1"+user.phone,pin:"0024"}));
  assert.equal((await call("list",again)).sessions[0].myStatus,"confirmed");
});

test("name edits follow the signed-in player across devices and abbreviate upcoming roster names",async t=>{
  const {call,game,adminSecret}=await fixture(t);
  const first=creds(await call("playerSignup",user));
  const other=creds(await call("playerLogin",user));
  await call("register",{...game,...first});
  assert.equal((await call("playerRename",{...first,playerSecret:randomUUID(),name:"Bad Edit"})).code,401);
  assert.equal((await call("playerRename",{...first,name:"   "})).code,400);
  assert.equal((await call("playerRename",{...first,name:"  Ana  Test  "})).name,"Ana Test");
  assert.equal((await call("list",other)).profileName,"Ana Test");
  assert.equal((await call("playerLogin",user)).identity.name,"Ana Test");
  const roster=await call("adminRoster",{sessionId:game.sessionId,adminSecret});
  assert.equal(roster.players[0].name,"Ana Test");
  assert.equal(roster.players[0].displayName,"Ana T.");
  assert.deepEqual((await call("list")).sessions[0].confirmed,[{name:"Ana T."}]);
  assert.equal((await call("list")).profileName,undefined);
});

test("renames reach legacy waitlists and both split hours but skip past games and other people",async t=>{
  const {call,store,game,adminSecret}=await fixture(t);
  const me=creds(await call("playerSignup",user));
  await call("register",{...game,...me});
  const preview=await call("adminSplitPreview",{adminSecret,sessionId:game.sessionId});
  const split=await call("adminSplitGame",{adminSecret,sessionId:game.sessionId,version:preview.version});
  assert.ok((await call("adminAddSupervisor",{adminSecret,sessionId:game.sessionId,toId:split.secondId,playerId:me.playerId})).ok);
  for(const [id,date] of [["past","2030-01-31"],["future","2030-02-03"]]){
    store.set("sessions/"+id,{id,date,start:"19:00",end:"20:00",status:"open",capacity:2,location:"Gym"});
    for(const [playerId,phone,status] of [["legacy","9705550101",id==="past"?"confirmed":"waitlist"],["other","9705550123","confirmed"]]){
      store.set("registrations/"+id+"/"+playerId,{sessionId:id,playerId,phone,status,name:user.name,createdAt:date});
    }
  }
  assert.equal((await call("playerRename",{...me,name:"María Elena López",phone:"9705550123"})).code,200);
  const {sessions}=await call("list");
  for(const id of [game.sessionId,split.secondId])
    assert.equal(sessions.find(s=>s.id===id).confirmed[0].name,"María L.");
  assert.equal(sessions.find(s=>s.id==="future").waitlist[0].name,"María L.");
  assert.equal(store.get("registrations/future/other").name,user.name);
  assert.equal(store.get("registrations/past/legacy").name,user.name);
  assert.ok(!JSON.stringify(sessions).includes("López"));
});

test("repeated wrong PINs pause login and old sessions expire",async t=>{
  const {call,advance}=await fixture(t);
  const a=creds(await call("playerSignup",user));
  for(let i=1;i<=5;i++)assert.equal((await call("playerLogin",{...user,pin:"0000"})).code,i===5?429:403);
  assert.equal((await call("playerLogin",user)).code,429);
  advance(901000);
  assert.ok((await call("playerLogin",user)).identity);
  advance(31*86400000);
  assert.equal((await call("list",a)).code,401);
});
