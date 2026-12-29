import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import test from "node:test";
import {createAPI} from "../netlify/lib/api-core.mjs";

test("only attendees can review, including archived games, and only admin sees private data", async t=>{
  const old=process.env.SOCCER_ADMIN_SECRET;
  const adminSecret=process.env.SOCCER_ADMIN_SECRET=randomUUID();
  t.after(()=>{if(old===undefined)delete process.env.SOCCER_ADMIN_SECRET;else process.env.SOCCER_ADMIN_SECRET=old});
  let now=Date.parse("2026-12-20T10:00:00-07:00");
  const records=new Map();
  const api=createAPI({
    now:()=>now,read:async(k,f)=>structuredClone(records.get(k)??f),
    save:async(k,v)=>records.set(k,structuredClone(v)),
    all:async prefix=>[...records].filter(([k])=>k.startsWith(prefix)).map(([,v])=>structuredClone(v))
  });
  const call=async(action,params={})=>{
    const result=await api({httpMethod:"POST",body:JSON.stringify({...params,action})});
    return {code:result.statusCode,...JSON.parse(result.body)};
  };
  await call("create",{adminSecret,date:"2026-12-20",start:"19:00",end:"21:00",capacity:2,location:"Gym"});
  const sessionId=(await call("list")).sessions[0].id;
  const users=["María Jane Pérez","Alex Test","Jo Waitlist"].map(name=>({
    name,sessionId,playerId:randomUUID(),playerSecret:randomUUID(),policyVersion:"player-v2",phone:"9705550100"
  }));
  for(const user of users)await call("register",user);
  const [player,noShow,waiting]=users;
  await call("adminAttendance",{adminSecret,sessionId,playerId:player.playerId,attended:true});
  const submit=(user,data={})=>call("submitReview",{...user,comment:"Great team!",rating:5,...data});
  assert.equal((await submit(player)).code,403);
  now+=22*60*60*1000; // 11 hours after the game ends.
  assert.equal((await submit(noShow)).code,403);
  await call("adminAttendance",{adminSecret,sessionId,playerId:noShow.playerId,attended:false,noShow:true});
  assert.equal((await submit(noShow)).code,403);
  assert.equal((await submit(waiting)).code,403);
  assert.equal((await submit(player,{playerSecret:randomUUID()})).code,403);
  const session=(await call("list",player)).sessions[0];
  assert.equal(session.reviewed,false);
  assert.equal(session.confirmed[0].name,"María P.");
  assert.ok(!JSON.stringify(session).includes("9705550100"));
  // A confirmed future signup in a new browser links to the old attendance.
  await call("create",{adminSecret,date:"2027-01-02",start:"19:00",end:"21:00",capacity:2,location:"Gym"});
  const next=(await call("list")).sessions[0].id;
  const returning={...player,sessionId:next,playerId:randomUUID(),playerSecret:randomUUID(),name:"María P.",phone:"+1 (970) 555-0100"};
  assert.equal((await call("register",returning)).status,"confirmed");
  assert.deepEqual((await call("reviewGames",returning)).games.map(g=>g.id),[sessionId]);
  assert.deepEqual((await call("reviewGames",{...returning,playerSecret:randomUUID()})).games,[]);
  assert.equal((await submit(returning)).code,403);
  const oldCard=(await call("list",returning)).sessions.find(g=>g.id===sessionId);
  assert.equal(oldCard.reviewed,false);
  assert.equal(oldCard.myStatus,null);
  assert.equal((await submit(returning,{sessionId})).code,200);
  assert.equal((await call("list",returning)).sessions.find(g=>g.id===sessionId).reviewed,true);
  assert.equal((await submit(player)).code,409);
  // Reset the fixture for the independent archived-game checks.
  records.delete("sessions/"+next);
  for(const key of records.keys())if(key.startsWith("reviews/"))records.delete(key);
  now+=5*86400000;
  assert.equal((await call("list",player)).sessions.length,0);
  assert.equal((await call("reviewGames",player)).games[0].name,"María P.");
  for(const data of [{rating:0},{rating:6},{comment:"970-555-0100"},{comment:"test@example.com"},{comment:" "}])
    assert.equal((await submit(player,data)).code,400);
  assert.equal((await submit(player,{name:"Fake",phone:"fake",status:"published"})).ok,true);
  assert.equal((await submit(player)).code,409);
  assert.deepEqual((await call("reviewGames",player)).games,[]);
  assert.deepEqual((await call("publicReviews")).reviews,[{name:"María P.",rating:5,comment:"Great team!"}]);
  assert.equal((await call("adminReviews")).code,403);
  const [review]=(await call("adminReviews",{adminSecret})).reviews;
  assert.equal(review.phone,"+19705550100");
  assert.equal(review.name,player.name);
  assert.equal(review.status,"published");
  assert.equal((await call("adminReviewStatus",{id:review.id,status:"published"})).code,403);
  // A different browser with matching attendance can review an older game.
  const reg=records.get("registrations/"+sessionId+"/"+player.playerId);
  const other=records.get("registrations/"+sessionId+"/"+noShow.playerId);
  const past="older-game";
  records.set("sessions/"+past,{...records.get("sessions/"+sessionId),id:past,date:"2026-11-01"});
  records.set("registrations/"+past+"/"+player.playerId,{...reg,sessionId:past,phone:"(970) 555-0100"});
  records.set("registrations/"+sessionId+"/"+noShow.playerId,{...other,attended:true,noShow:false});
  assert.deepEqual((await call("reviewGames",noShow)).games,[]);
  assert.equal((await submit(noShow,{sessionId:past})).code,403);
  assert.equal((await submit(noShow)).code,409);
  records.set("registrations/"+sessionId+"/"+noShow.playerId,{...other,name:player.name,attended:true,noShow:false});
  assert.deepEqual((await call("reviewGames",noShow)).games.map(g=>g.id),[past]);
  assert.equal((await submit(noShow,{sessionId:past,phone:"1234567890"})).code,200);
  assert.equal((await submit(player,{sessionId:past})).code,409);
  assert.equal((await call("publicReviews")).reviews.length,2);
  const older=(await call("adminReviews",{adminSecret})).reviews.find(r=>r.sessionId===past);
  await call("adminReviewStatus",{adminSecret,id:older.id,status:"hidden"});
  assert.equal((await submit(player,{sessionId:past})).code,409);
  assert.deepEqual((await call("publicReviews")).reviews,[{name:"María P.",rating:5,comment:"Great team!"}]);
  await call("adminReviewStatus",{adminSecret,id:review.id,status:"hidden"});
  assert.deepEqual((await call("publicReviews")).reviews,[]);
  assert.equal((await call("adminReviews",{adminSecret})).reviews[0].status,"hidden");
});
