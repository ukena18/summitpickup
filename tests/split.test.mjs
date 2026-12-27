import {test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createAPI} from "../netlify/lib/api-core.mjs";

async function fixture(t,count=10) {
  const adminSecret=randomUUID();
  const before=process.env.SOCCER_ADMIN_SECRET;
  process.env.SOCCER_ADMIN_SECRET=adminSecret;
  t.after(()=>{if(before===undefined)delete process.env.SOCCER_ADMIN_SECRET;else process.env.SOCCER_ADMIN_SECRET=before});
  const records=new Map();
  let instant=Date.parse("2030-02-01T17:00:00-07:00"),fail=false;
  const api=createAPI({
    read:async(k,f)=>structuredClone(records.get(k)??f),
    save:async(k,v)=>{
      if(fail && k.startsWith("registrations/")){fail=false;throw Error("Simulated failure")}
      records.set(k,structuredClone(v));
    },
    claimSplit:async(k,expected,value)=>{
      if(JSON.stringify(records.get(k))!==JSON.stringify(expected))return false;
      records.set(k,structuredClone(value));return true;
    },
    all:async p=>[...records].filter(([k])=>k.startsWith(p)).map(([,v])=>structuredClone(v)),
    now:()=>instant
  });
  const call=async(action,data={})=>{
    const response=await api({httpMethod:"POST",body:JSON.stringify({action,adminSecret,...data})});
    return {code:response.statusCode,...JSON.parse(response.body)};
  };
  const options={date:"2030-02-01",start:"19:30",end:"21:30",capacity:16,subSpots:2,location:"Indoor Field",venue:"indoor",alert:"notice",note:"Bring water"};
  await call("create",options);
  const sessionId=(await call("list")).sessions[0].id;
  const users=[];
  for(let i=0;i<count;i++){
    const user={sessionId,name:"Player Smith",playerId:randomUUID(),playerSecret:randomUUID(),phone:String(9705550100+i),policyVersion:"player-v2"};
    users.push(user);await call("register",user);
    records.get("registrations/"+sessionId+"/"+user.playerId).createdAt=new Date(instant+i).toISOString();
  }
  const preview=await call("adminSplitPreview",{sessionId});
  const split={sessionId,version:preview.version};
  return {call,users,preview,split,options,records,start:()=>instant+=3*3600000,fail:()=>fail=true};
}

test("7v7 fills hour one before hour two, then asks the admin only after the waitlist runs out",async t=>{
  const {call,users,preview,split}=await fixture(t,19);
  assert.deepEqual(preview.groups.map(g=>[g.start,g.end,g.players.length]),[["19:30","20:30",14],["20:30","21:30",5]]);
  assert.equal(preview.capacity,14);
  assert.equal(preview.groups[0].players[0].name,"Player S.");
  assert.ok(!JSON.stringify(preview).includes("970555"));
  const {secondId,ok}=await call("adminSplitGame",split);
  assert.ok(ok);
  assert.equal((await call("adminSplitGame",split)).code,409);
  const schedule=async()=> (await call("adminList")).sessions;
  const sessions=await schedule();
  assert.deepEqual(sessions.map(s=>s.id),[split.sessionId,secondId]);
  for(const [i,s] of sessions.entries()){
    assert.equal(s.capacity,14);assert.equal(s.subSpots,0);
    assert.equal(s.endsAt-s.startsAt,3600000);
    assert.equal(s.note,"Bring water");assert.equal(s.venue,"indoor");
    assert.equal(s.pending.length,i?5:0);
    const {players}=await call("adminRoster",{sessionId:s.id});
    assert.deepEqual(players.map(p=>p.playerId),users.slice(i*14,i*14+14).map(u=>u.playerId));
    assert.ok(players.every(p=>p.status==="confirmed"&&!p.substitute));
    if(!i){
      assert.equal((await call("list",users[0])).sessions[0].myMove,"Game split");
      continue;
    }
    assert.equal(players[2].promotion.from,"waitlist");
    assert.ok(s.pending.includes(players[2].promotion.id));
    assert.ok((await call("adminContacted",{sessionId:s.id,promotionId:players[4].promotion.id})).ok);
  }
  const mine=await call("list",users[14]);
  assert.equal(mine.sessions[0].secondHourId,secondId);
  assert.equal(mine.sessions[1].secondHourId,undefined);
  assert.deepEqual(mine.sessions.map(s=>s.myStatus),[null,"confirmed"]);
  await call("cancel",users[1]);
  const [first,second]=await schedule();
  assert.equal(second.confirmedCount,5);
  assert.deepEqual(first.vacancy,{spots:1,secondId,candidates:users.slice(14).map(u=>u.playerId)});
  assert.equal((await call("list")).sessions[0].vacancy,undefined);
  assert.equal((await call("register",users[14])).code,409);
  assert.ok((await call("cancel",{...users[14],sessionId:secondId})).ok);
  const rejoin=await call("register",{...users[14],playerId:randomUUID()});
  assert.equal(rejoin.sessionId,secondId);
  assert.equal((await schedule())[0].confirmedCount,13);
  const extra={...users[0],sessionId:secondId,playerId:randomUUID(),phone:"9705550199"};
  assert.equal((await call("register",extra)).sessionId,split.sessionId);
  assert.equal((await schedule())[0].vacancy,undefined);
});

test("only the organizer can move or swap players and waitlist promotions are preserved",async t=>{
  const {call,split,users}=await fixture(t,29);
  const {secondId}=await call("adminSplitGame",split);
  const move={sessionId:split.sessionId,playerId:users[0].playerId,toId:secondId};
  assert.equal((await call("adminMoveHour",{...move,adminSecret:""})).code,403);
  assert.equal((await call("adminMoveHour",move)).code,409);
  assert.ok((await call("adminMoveHour",{...move,swapId:users[14].playerId})).ok);
  const status=async user=>(await call("list",user)).sessions.map(s=>s.myStatus);
  assert.deepEqual(await status(users[0]),[null,"confirmed"]);
  assert.deepEqual(await status(users[14]),["confirmed",null]);
  const changedHours=async user=>(await call("list",{...user,adminSecret:""})).sessions
    .filter(s=>s.myMove==="Hour changed").map(s=>s.id);
  assert.deepEqual(await changedHours(users[0]),[secondId]);
  assert.deepEqual(await changedHours(users[14]),[split.sessionId]);
  assert.deepEqual(await changedHours(users[1]),[]);
  assert.deepEqual(await changedHours({...users[0],playerSecret:users[1].playerSecret}),[]);
  assert.deepEqual(await changedHours({}),[]);
  assert.ok((await call("cancel",{...users[15],sessionId:secondId})).ok);
  assert.ok((await call("adminMoveHour",{...move,playerId:users[2].playerId})).ok);
  assert.deepEqual(await status(users[2]),[null,"confirmed"]);
  assert.deepEqual(await changedHours(users[2]),[secondId]);
  assert.deepEqual(await changedHours(users[28]),[]);
  assert.deepEqual(await status(users[28]),["confirmed",null]);
  const first=(await call("adminList")).sessions[0];
  const {players}=await call("adminRoster",{sessionId:first.id});
  // The manual swap into hour one and the waitlist promotion both require follow-up.
  assert.deepEqual(new Set(first.pending),new Set([14,28].map(i=>
    players.find(p=>p.playerId===users[i].playerId).promotion.id)));
  assert.ok((await call("cancel",{...users[2],sessionId:secondId})).ok);
  assert.deepEqual(await changedHours(users[2]),[]);
  await call("cancel",users[3]);
  assert.equal((await call("register",users[2])).sessionId,secondId);
});

test("only the moved player can acknowledge their current hour, separately from organizer contact",async t=>{
  const {call,split,users,start}=await fixture(t,15);
  const {secondId}=await call("adminSplitGame",split);
  const first=split.sessionId;
  const swap=()=>call("adminMoveHour",{sessionId:first,toId:secondId,playerId:users[0].playerId,swapId:users[14].playerId});
  assert.ok((await swap()).ok);
  const player=async user=>(await call("list",{...user,adminSecret:""})).sessions[1];
  const game=async ()=>(await call("adminList")).sessions[1];
  const promotionId=(await player(users[0])).myHourId;
  assert.ok(promotionId);
  const payload={...users[0],sessionId:secondId,promotionId,adminSecret:""};
  assert.equal((await player(users[1])).myHourId,undefined);
  assert.equal((await call("confirmHour",{...payload,playerSecret:users[1].playerSecret})).code,403);
  assert.equal((await call("confirmHour",{...payload,promotionId:randomUUID()})).code,409);
  assert.ok((await game()).pending.includes(promotionId));
  assert.ok((await call("adminContacted",{sessionId:secondId,promotionId})).ok);
  assert.equal((await game()).hourReplies[0].state,"contacted");
  assert.equal((await player(users[0])).myHourSeen,false);
  assert.ok((await call("confirmHour",payload)).ok);
  assert.equal((await player(users[0])).myHourSeen,true);
  assert.equal((await player({})).hourReplies,undefined);
  assert.equal((await game()).hourReplies[0].state,"seen");
  assert.equal((await call("list",users[14])).sessions[0].myHourSeen,false);
  assert.ok((await call("adminMoveHour",{sessionId:first,toId:secondId,playerId:users[14].playerId,swapId:users[0].playerId})).ok);
  assert.ok((await swap()).ok);
  assert.equal((await call("confirmHour",payload)).code,409);
  payload.promotionId=(await player(users[0])).myHourId;
  assert.equal((await player(users[0])).myHourSeen,false);
  assert.ok((await call("confirmHour",payload)).ok);
  assert.ok(!(await game()).pending.includes(payload.promotionId));
  assert.equal((await game()).hourReplies[0].state,"seen");
  start(); start(); // Advance six hours, past the second game.
  assert.equal((await call("confirmHour",payload)).code,409);
  assert.deepEqual((await game()).hourReplies,[]);
});

test("only an admin can add a confirmed supervisor to both hours without moving anyone",async t=>{
  const {call,split,users,records}=await fixture(t,15);
  const {secondId}=await call("adminSplitGame",split);
  const sessionId=split.sessionId,playerId=users[0].playerId;
  const add={sessionId,toId:secondId,playerId};
  const source=records.get("registrations/"+sessionId+"/"+playerId);
  source.attended=true;
  assert.equal((await call("adminAddSupervisor",{...add,adminSecret:""})).code,403);
  assert.equal((await call("adminAddSupervisor",{...add,swapId:users[14].playerId})).code,409);
  assert.ok((await call("adminAddSupervisor",add)).ok);
  assert.equal((await call("adminAddSupervisor",add)).code,409);
  assert.equal((await call("adminMoveHour",add)).code,409);
  const mine=(await call("list",users[0])).sessions;
  assert.deepEqual(mine.map(g=>g.myStatus),["confirmed","confirmed"]);
  assert.deepEqual(mine.map(g=>g.confirmedCount),[14,2]);
  assert.equal(mine[1].myMove,"Supervisor added");
  assert.equal(mine[1].supervisorIds,undefined);
  assert.equal((await call("list",users[1])).sessions[1].myHourId,undefined);
  assert.ok((await call("confirmHour",{...users[0],sessionId:secondId,promotionId:mine[1].myHourId})).ok);
  const admin=(await call("adminList")).sessions;
  assert.deepEqual(admin.map(g=>g.supervisorIds),[[playerId],[playerId]]);
  assert.equal(admin[1].hourReplies[0].state,"seen");
  assert.equal(records.get("registrations/"+secondId+"/"+playerId).attended,undefined);
  assert.equal((await call("register",{...users[1],sessionId:secondId})).code,409);
  assert.ok((await call("cancel",{...users[0],sessionId:secondId})).ok);
  assert.deepEqual((await call("adminList")).sessions[0].supervisorIds,[]);
  assert.deepEqual((await call("list",users[0])).sessions.map(g=>g.myStatus),["confirmed",null]);
  assert.equal((await call("register",{...users[0],sessionId:secondId})).code,409);
});

test("supervisors cannot displace a full roster or skip the waitlist",async t=>{
  const {call,split,users}=await fixture(t,29);
  const {secondId}=await call("adminSplitGame",split);
  const add={sessionId:split.sessionId,toId:secondId,playerId:users[0].playerId};
  assert.equal((await call("adminAddSupervisor",add)).code,409);
  await call("cancel",{...users[14],sessionId:secondId});
  assert.equal((await call("adminAddSupervisor",{...add,playerId:users[28].playerId})).code,409);
});

test("overflow beyond 28 waits in signup order for hour one",async t=>{
  const {call,users,split}=await fixture(t,30);
  await call("adminSplitGame",split);
  await call("cancel",users[0]);
  assert.equal((await call("list",users[28])).sessions[0].myStatus,"confirmed");
  assert.equal((await call("list",users[29])).sessions[0].myStatus,"waitlist");
  assert.equal((await call("adminList")).sessions[0].vacancy,undefined);
});

test("split rejects unauthorized requests, outdated previews, started and short games",async t=>{
  const {call,users,split,options,start}=await fixture(t,4);
  for(const action of ["adminSplitPreview","adminSplitGame"])assert.equal((await call(action,{...split,adminSecret:""})).code,403);
  await call("cancel",users[0]);
  assert.equal((await call("adminSplitGame",split)).code,409);
  assert.equal((await call("list")).sessions.length,1);
  await call("update",{...options,...split,end:"21:00"});
  assert.equal((await call("adminSplitPreview",split)).code,409);
  await call("update",{...options,...split});
  start();
  assert.equal((await call("adminSplitPreview",split)).code,409);
});

test("a failed split restores the roster and concurrent confirmations only create one extra game",async t=>{
  const {call,split,users,fail}=await fixture(t,4);
  fail();
  assert.equal((await call("adminSplitGame",split)).code,500);
  assert.deepEqual((await call("adminRoster",split)).players.map(p=>p.playerId),users.map(u=>u.playerId));
  const results=await Promise.all([call("adminSplitGame",split),call("adminSplitGame",split)]);
  assert.deepEqual(results.map(r=>r.code).sort(),[200,409]);
  assert.deepEqual((await call("list")).sessions.map(s=>s.confirmedCount),[4,0]);
});

test("admin refresh recovers an interrupted split on either side of publication",async t=>{
  const {call,split,records,users}=await fixture(t,4);
  const key="sessions/"+split.sessionId;
  const game=records.get(key),secondId=randomUUID();
  const original=users.map(u=>records.get("registrations/"+u.sessionId+"/"+u.playerId));
  records.set("splitHistory/"+secondId,{game,original,mid:"20:30"});
  const lock={...game,splitLock:secondId,splitStarted:0};
  records.set(key,lock);
  records.set("registrations/"+game.id+"/"+users[0].playerId,{...original[0],status:"moved"});
  assert.equal((await call("register",users[1])).code,409);
  assert.equal((await call("adminList")).sessions[0].confirmedCount,4);
  assert.deepEqual(records.get(key),game);
  records.set(key,lock);
  records.set("sessions/"+secondId,{...game,id:secondId,start:"20:30"});
  assert.equal((await call("adminList")).sessions.length,2);
  assert.equal(records.get(key).end,"20:30");
  assert.equal(records.get(key).splitLock,undefined);
});

test("split limits browser and phone across confirmed, waitlisted and legacy hours",async t=>{
  const {call,split,users,records}=await fixture(t,28);
  const {secondId}=await call("adminSplitGame",split);
  delete records.get("sessions/"+secondId).firstHourId;
  const second={...users[0],sessionId:secondId};
  assert.equal((await call("register",{...second,phone:"9705550133"})).code,409);
  assert.equal((await call("register",{...second,playerId:randomUUID(),phone:"+1 (970) 555-0100"})).code,409);
  assert.equal((await call("register",{...users[15],playerId:randomUUID()})).code,409);
  const waiting={...users[0],playerId:randomUUID(),phone:"9705550199"};
  assert.equal((await call("register",waiting)).status,"waitlist");
  assert.equal((await call("register",{...waiting,sessionId:secondId})).code,409);
  assert.equal((await call("list",waiting)).sessions[1].otherHourBooked,true);
  assert.ok((await call("cancel",waiting)).ok);
  const result=await call("register",{...waiting,sessionId:secondId});
  assert.equal(result.status,"waitlist");
  assert.equal(result.sessionId,split.sessionId);
});

test("split preview counts duplicate phones once and simultaneous signups get one hour",async t=>{
  const {call,split,users,records}=await fixture(t,15);
  records.get("registrations/"+split.sessionId+"/"+users[14].playerId).phone=users[0].phone;
  const {version,duplicates,groups}=await call("adminSplitPreview",split);
  assert.equal(duplicates,1);
  assert.deepEqual(groups.map(g=>g.players.length),[14,0]);
  const {secondId}=await call("adminSplitGame",{...split,version});
  const user={...users[0],playerId:randomUUID(),phone:"9705550198"};
  const results=await Promise.all([call("register",user),call("register",{...user,sessionId:secondId})]);
  assert.deepEqual(results.map(r=>r.code).sort(),[200,409]);
  assert.equal((await call("list",user)).sessions.filter(s=>s.myStatus).length,1);
});
