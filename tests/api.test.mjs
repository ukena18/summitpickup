import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createAPI } from "../netlify/lib/api-core.mjs";

// Test-only storage fixture; production uses a locked Postgres transaction.
function fixture() {
  const records = new Map();
  const handler = createAPI({
    read: async (key, fallback) =>
      structuredClone(records.get(key) ?? fallback),
    save: async (key, value) => records.set(key, structuredClone(value)),
    all: async (prefix) =>
      [...records]
        .filter(([key]) => key.startsWith(prefix))
        .map(([, value]) => structuredClone(value)),
  });
  return async (body) => {
    const result = await handler({
      httpMethod: body ? "POST" : "GET",
      body: JSON.stringify(body),
    });
    return { status: result.statusCode, ...JSON.parse(result.body) };
  };
}

test("organizer authorization protects login, create, update, delete and audit", async (t) => {
  const original = process.env.SOCCER_ADMIN_SECRET;
  process.env.SOCCER_ADMIN_SECRET = randomUUID();
  t.after(() => {
    if (original === undefined) delete process.env.SOCCER_ADMIN_SECRET;
    else process.env.SOCCER_ADMIN_SECRET = original;
  });
  const call = fixture();
  for (const action of ["login", "create", "update", "delete", "audit"]) {
    assert.equal(
      (await call({ action, adminSecret: randomUUID() })).status,
      403,
    );
  }
  assert.equal(
    (
      await call({
        action: "login",
        adminSecret: process.env.SOCCER_ADMIN_SECRET,
      })
    ).ok,
    true,
  );
});

test("registration counts, edits, waitlist promotion and removal use saved records", async (t) => {
  const original = process.env.SOCCER_ADMIN_SECRET;
  const adminSecret = randomUUID();
  process.env.SOCCER_ADMIN_SECRET = adminSecret;
  t.after(() => {
    if (original === undefined) delete process.env.SOCCER_ADMIN_SECRET;
    else process.env.SOCCER_ADMIN_SECRET = original;
  });
  const call = fixture();
  const fields = {
    date: "2099-01-01",
    start: "18:00",
    end: "20:00",
    location: "Frisco gym",
    capacity: 2,
  };
  assert.equal(
    (await call({ action: "create", adminSecret, ...fields })).ok,
    true,
  );
  const sessionId = (await call()).sessions[0].id;
  const players = Array.from({ length: 4 }, (_, i) => ({
    playerId: randomUUID(),
    playerSecret: randomUUID(),
    policyVersion: "player-v2", phone: "970-555-0100", name: "Player " + i,
  }));
  for (const policyVersion of [undefined, "player-v1", "outdated"]) {
    const result = await call({ action: "register", sessionId, ...players[0], policyVersion });
    assert.equal(result.status, 409);
  }
  for (let i = 0; i < 4; i++) {
    const result = await call({ action: "register", sessionId, ...players[i] });
    assert.equal(result.status, i < 2 ? "confirmed" : "waitlist");
  }
  const { logs: signupLogs } = await call({ action: "audit", adminSecret });
  const signups = signupLogs.filter(log => log.action === "registered");
  assert.equal(signups.length, 4);
  for (const { at, detail } of signups) {
    assert.ok(Number.isFinite(Date.parse(at)));
    assert.equal(detail.policyVersion, "player-v2");
    assert.equal(detail.sessionId, sessionId);
    assert.ok(players.some(p => p.playerId === detail.playerId));
  }
  assert.equal(
    (await call({ action: "register", sessionId, ...players[0] })).status,
    409,
  );
  const list = async (player) =>
    (await call({ action: "list", ...player })).sessions[0];
  let game = await list(players[0]);
  assert.equal(game.confirmedCount, 2);
  assert.equal(game.waitlistCount, 2);
  assert.equal(game.myStatus, "confirmed");
  assert.equal(
    (await list({ ...players[0], playerSecret: randomUUID() })).myStatus,
    null,
  );
  assert.ok(
    !JSON.stringify((await call()).sessions).includes(players[0].playerId),
  );
  assert.ok(!JSON.stringify((await call()).sessions).includes("secretHash"));
  assert.equal(
    (
      await call({
        action: "update",
        sessionId,
        adminSecret,
        ...fields,
        capacity: 1,
      })
    ).status,
    400,
  );
  const updated = {
    action: "update",
    sessionId,
    adminSecret,
    ...fields,
    capacity: 4,
    location: "New field",
  };
  assert.equal((await call(updated)).ok, true);
  game = await list(players[2]);
  assert.equal(game.location, "New field");
  assert.equal(game.confirmedCount, 4);
  assert.equal(game.waitlistCount, 0);
  assert.equal(game.myStatus, "confirmed");
  assert.equal((await call({ ...updated, capacity: 3 })).status, 409);
  assert.equal(
    (
      await call({
        action: "cancel",
        sessionId,
        ...players[0],
        playerSecret: randomUUID(),
      })
    ).status,
    403,
  );
  assert.equal(
    (await call({ action: "cancel", sessionId, ...players[0] })).ok,
    true,
  );
  assert.equal((await list(players[0])).confirmedCount, 3);
  assert.equal((await list(players[0])).myStatus, null);
  const logs = await call({ action: "audit", adminSecret });
  assert.ok(logs.logs.some((log) => log.action === "updated"));
  assert.equal(
    (await call({ action: "delete", sessionId, adminSecret })).ok,
    true,
  );
  assert.equal((await call()).sessions.length, 0);
  assert.equal(
    (await call({ action: "register", sessionId, ...players[0] })).status,
    404,
  );
});

test("invalid calendar dates and times cannot create a game", async (t) => {
  const original = process.env.SOCCER_ADMIN_SECRET;
  const adminSecret = randomUUID();
  process.env.SOCCER_ADMIN_SECRET = adminSecret;
  t.after(() => {
    if (original === undefined) delete process.env.SOCCER_ADMIN_SECRET;
    else process.env.SOCCER_ADMIN_SECRET = original;
  });
  const call = fixture();
  const fields = {
    action: "create",
    adminSecret,
    date: "2099-02-30",
    start: "18:00",
    end: "20:00",
    capacity: 10,
    location: "Gym",
  };
  assert.equal((await call(fields)).status, 400);
  assert.equal(
    (await call({ ...fields, date: "2099-02-28", end: "25:00" })).status,
    400,
  );
  assert.equal((await call()).sessions.length, 0);
});

test("cancellation immediately promotes the first waiting player", async (t) => {
  const original = process.env.SOCCER_ADMIN_SECRET;
  const adminSecret = randomUUID();
  process.env.SOCCER_ADMIN_SECRET = adminSecret;
  t.after(() => {
    if (original === undefined) delete process.env.SOCCER_ADMIN_SECRET;
    else process.env.SOCCER_ADMIN_SECRET = original;
  });
  const call = fixture();
  await call({
    action: "create",
    adminSecret,
    date: "2099-01-02",
    start: "18:00",
    end: "20:00",
    location: "Gym",
    capacity: 2,
  });
  const sessionId = (await call()).sessions[0].id;
  const players = Array.from({ length: 3 }, (_, i) => ({
    playerId: randomUUID(),
    playerSecret: randomUUID(),
    policyVersion: "player-v2", phone: "970-555-0100", name: "Player " + i,
  }));
  for (const player of players)
    await call({ action: "register", sessionId, ...player });
  assert.equal(
    (await call({ action: "list", ...players[2] })).sessions[0].myStatus,
    "waitlist",
  );
  await call({ action: "cancel", sessionId, ...players[0] });
  const game = (await call({ action: "list", ...players[2] })).sessions[0];
  assert.equal(game.myStatus, "confirmed");
  assert.equal(game.confirmedCount, 2);
  assert.equal(game.waitlistCount, 0);
});

test("organizer can edit and remove a player while keeping device authentication private", async (t) => {
  const original = process.env.SOCCER_ADMIN_SECRET;
  const adminSecret = randomUUID();
  process.env.SOCCER_ADMIN_SECRET = adminSecret;
  t.after(() => { if (original === undefined) delete process.env.SOCCER_ADMIN_SECRET; else process.env.SOCCER_ADMIN_SECRET = original; });
  const call = fixture();
  await call({action:"create",adminSecret,date:"2099-02-01",start:"18:00",end:"19:00",location:"Gym",capacity:2});
  const sessionId = (await call()).sessions[0].id;
  const players = Array.from({length:3},(_,i)=>({playerId:randomUUID(),playerSecret:randomUUID(),policyVersion:"player-v2",phone:"970-555-0100",name:"Player "+i}));
  for (const p of players) assert.equal((await call({action:"register",sessionId,...p})).ok,true);
  assert.equal((await call({action:"adminRoster",sessionId,adminSecret:"invalid"})).status,403);
  let res = await call({action:"adminRoster",sessionId,adminSecret});
  assert.equal(res.players.length,3);
  assert.equal(res.players[0].phone, "+19705550100");
  assert.equal(res.players.find(p=>p.status==="waitlist").phone, "+19705550100");
  for (const action of ["list","adminList","audit"]) {
    const result = await call({action,adminSecret});
    assert.ok(!JSON.stringify(result).includes("9705550100"));
  }
  for (const phone of [undefined,"","123","9705550100abc"]) {
    assert.equal((await call({action:"register",sessionId,...players[0],phone})).status,400);
  }
  assert.ok(!JSON.stringify(res).includes("secretHash"));
  assert.ok(!JSON.stringify(res).includes(players[0].playerSecret));
  assert.equal((await call({action:"adminEditPlayer",sessionId,adminSecret,playerId:players[0].playerId,name:"Renamed Player"})).ok,true);
  res = await call({action:"adminRoster",sessionId,adminSecret});
  assert.equal(res.players.find(p=>p.playerId===players[0].playerId).name,"Renamed Player");
  assert.equal(res.players.find(p=>p.playerId===players[0].playerId).displayName,"Renamed P.");
  assert.equal((await call()).sessions[0].confirmed[0].name,"Renamed P.");
  assert.equal((await call({action:"adminRemovePlayer",sessionId,adminSecret,playerId:players[0].playerId})).ok,true);
  res = await call({action:"adminRoster",sessionId,adminSecret});
  assert.equal(res.players.length,2);
  assert.equal(res.players.filter(p=>p.status==="confirmed").length,2);
  assert.equal((await call({action:"adminRemovePlayer",sessionId,adminSecret,playerId:players[0].playerId})).status,404);
});

test("player and admin schedules put active games first and recent results last", async t => {
  const original = process.env.SOCCER_ADMIN_SECRET;
  const adminSecret = process.env.SOCCER_ADMIN_SECRET = randomUUID();
  t.after(() => {
    if (original === undefined) delete process.env.SOCCER_ADMIN_SECRET;
    else process.env.SOCCER_ADMIN_SECRET = original;
  });
  const games = [20,25,21,22,24,23].map(day => ({
    id:String(day),date:"2026-12-"+day,start:"19:00",end:"21:00",
    status: day===23 ? "cancelled" : "open"
  }));
  const handler = createAPI({
    now:()=>Date.parse("2026-12-22T08:00:00-07:00"),
    read:async()=>null,
    all:async prefix=>prefix==="sessions/" ? games : []
  });
  for (const action of ["list","adminList"]) {
    const response = await handler({httpMethod:"POST",body:JSON.stringify({action,adminSecret})});
    const {sessions} = JSON.parse(response.body);
    assert.deepEqual(sessions.filter(s=>!s.archived).map(s=>s.id),["22","24","25","23","21"]);
    assert.deepEqual(sessions.filter(s=>s.archived).map(s=>s.id),action==="adminList"?["20"]:[]);
  }
});

test('past games archive 12 hours after end in Denver, remain in admin history, and track attendance', async (t) => {
  const original=process.env.SOCCER_ADMIN_SECRET;
  process.env.SOCCER_ADMIN_SECRET='test-admin-password';
  t.after(()=>{if(original===undefined)delete process.env.SOCCER_ADMIN_SECRET;else process.env.SOCCER_ADMIN_SECRET=original;});
  const records=new Map();
  let clock=Date.parse('2026-11-11T23:00:00Z');
  const handler=createAPI({
    now:()=>clock,
    read:async(k,f)=>structuredClone(records.get(k)??f),
    save:async(k,v)=>records.set(k,structuredClone(v)),
    all:async prefix=>[...records].filter(([k])=>k.startsWith(prefix)).map(([,v])=>structuredClone(v))
  });
  const request=async body=>{const r=await handler({httpMethod:'POST',body:JSON.stringify(body)});return {status:r.statusCode,...JSON.parse(r.body)}};
  const adminSecret=process.env.SOCCER_ADMIN_SECRET;
  assert.equal((await request({action:'create',adminSecret,date:'2026-11-11',start:'18:00',end:'20:00',location:'Frisco Gym',capacity:15})).ok,true);
  const publicBefore=await request({action:'list'});
  const id=publicBefore.sessions[0].id;
  const player={playerId:randomUUID(),playerSecret:randomUUID(),policyVersion:'player-v2',phone:'970-555-0100',name:'Attendance Test'};
  assert.equal((await request({action:'register',sessionId:id,...player})).status,'confirmed');
  assert.equal((await request({action:'adminList',adminSecret:'wrong'})).status,403);
  assert.equal((await request({action:'adminAttendance',adminSecret:'wrong',sessionId:id,playerId:player.playerId,attended:true})).status,403);
  assert.equal((await request({action:'adminAttendance',adminSecret,sessionId:id,playerId:player.playerId,attended:true})).ok,true);
  assert.equal((await request({action:'adminList',adminSecret})).sessions[0].attendedCount,1);
  // 20:00 Wednesday in Frisco is 03:00 UTC Thursday. Archive at 15:00 UTC Thursday.
  clock=Date.parse('2026-11-12T14:59:59.999Z');
  assert.equal((await request({action:'list'})).sessions.length,1);
  assert.equal((await request({action:'adminList',adminSecret})).sessions[0].archived,false);
  clock=Date.parse('2026-11-12T15:00:00Z');
  assert.equal((await request({action:'list'})).sessions.length,0);
  const archive=(await request({action:'adminList',adminSecret})).sessions;
  assert.equal(archive.length,1);
  assert.equal(archive[0].archived,true);
  assert.equal(archive[0].attendedCount,1);
  assert.equal((await request({action:'adminRoster',adminSecret,sessionId:id})).players[0].attended,true);
  assert.equal((await request({action:'adminAttendance',adminSecret,sessionId:id,playerId:player.playerId,attended:false})).ok,true);
  assert.equal((await request({action:'adminList',adminSecret})).sessions[0].attendedCount,0);
});

test("impact is admin-only and counts ended games and recorded visits by year", async t => {
  const adminSecret = randomUUID();
  const original = process.env.SOCCER_ADMIN_SECRET;
  process.env.SOCCER_ADMIN_SECRET = adminSecret;
  t.after(() => {
    if (original === undefined) delete process.env.SOCCER_ADMIN_SECRET;
    else process.env.SOCCER_ADMIN_SECRET = original;
  });
  const games = ["2025-12-30","2026-01-01","2026-01-02","2026-01-03","2026-01-04","2026-01-05"]
    .map((date,i) => ({id:String(i), date, start:"18:00", end:"19:30", status:i===3?"deleted":"open"}));
  const player = {status:"confirmed", attended:true, phone:"+19705550100", playerId:"first", createdAt:"2025-12-01"};
  const handler = createAPI({
    now: () => Date.parse("2026-01-05T02:30:00Z"),
    read:async()=>null,
    all: async prefix => {
      if (prefix==="sessions/") return games;
      if (prefix==="registrations/1/") return [
        {...player, playerId:"other-device"}, {...player, phone:null, playerId:"second"},
        {...player, status:"waitlist"}, {...player, status:"cancelled"},
      ];
      if (prefix==="registrations/2/") return [{...player, attended:undefined}];
      return [player];
    },
  });
  const request = body => handler({httpMethod:"POST",body:JSON.stringify(body)});
  assert.equal((await request({action:"adminList"})).statusCode,403);
  assert.equal((await request({action:"adminList",adminSecret:"wrong"})).statusCode,403);
  const publicData = JSON.parse((await request({action:"list", adminSecret})).body);
  assert.ok(!("impact" in publicData));
  assert.ok(publicData.sessions.every(s => !("attendedCount" in s)));
  const {impact} = JSON.parse((await request({action:"adminList",adminSecret})).body);
  assert.deepEqual(impact.all, {games:4, minutes:360, visits:4, unique:2, tracked:3, breakdown:{2025:1,2026:3}});
  assert.deepEqual(impact[2026], {games:3, minutes:270, visits:3, unique:2, tracked:2, breakdown:{"01":3}});
});

test("snow alerts keep the roster, block new registrations and protect ride contacts", async t => {
  const original = process.env.SOCCER_ADMIN_SECRET, adminSecret=randomUUID();
  process.env.SOCCER_ADMIN_SECRET=adminSecret;
  t.after(()=>{if(original===undefined)delete process.env.SOCCER_ADMIN_SECRET;else process.env.SOCCER_ADMIN_SECRET=original});
  const call=fixture();
  const game={adminSecret,date:"2099-01-01",start:"19:00",end:"21:00",capacity:2,location:"Summit High School Indoor Turf",venue:"indoor"};
  await call({...game,action:"create"});
  const sessionId=(await call()).sessions[0].id;
  const players=Array.from({length:4},(_,i)=>({sessionId,playerId:randomUUID(),playerSecret:randomUUID(),name:"Player "+i,phone:"9705550101",policyVersion:"player-v2"}));
  for(const p of players.slice(0,3))await call({...p,action:"register"});
  const ride={kind:"offer",town:"Frisco",contact:"9705550188",share:true};
  const post={action:"setRide",...players[0],ride};
  assert.equal((await call({...post,ride:{...ride,share:false}})).status,400);
  assert.equal((await call({...post,playerSecret:"bad"})).status,403);
  assert.equal((await call(post)).rides[0].mine,true);
  assert.equal((await call({action:"rides",...players[1]})).rides[0].contact,ride.contact);
  assert.equal((await call({action:"rides",...players[2]})).status,403);
  assert.equal((await call({action:"rides",sessionId})).status,403);
  assert.ok(!JSON.stringify(await call()).includes(ride.contact));
  assert.equal((await call({...post,ride:null})).rides.length,0);
  const update={...game,action:"update",sessionId,alert:"snow",note:"Road closed"};
  assert.equal((await call({...update,adminSecret:"bad"})).status,403);
  assert.ok((await call(update)).ok);
  const cancelled=(await call()).sessions[0];
  assert.equal(cancelled.status,"cancelled");
  assert.equal(cancelled.confirmedCount,2);
  assert.equal(cancelled.note,"Road closed");
  assert.equal((await call({...players[3],action:"register"})).status,404);
  assert.equal((await call(post)).status,409);
  await call({...players[1],action:"cancel"});
  assert.equal((await call()).sessions[0].waitlistCount,1);
  await call({...update,alert:"normal",note:""});
  assert.equal((await call()).sessions[0].confirmedCount,2);
  assert.equal((await call()).sessions[0].status,"open");
});

test("support drafts, live snapshots, annual totals and volunteer privacy",async t=>{
  const original=process.env.SOCCER_ADMIN_SECRET;
  const adminSecret=process.env.SOCCER_ADMIN_SECRET=randomUUID();
  t.after(()=>{if(original===undefined)delete process.env.SOCCER_ADMIN_SECRET;else process.env.SOCCER_ADMIN_SECRET=original});
  const call=fixture();
  const page={goal:250000,raised:8000,links:{once:"https://example.org/give"},sponsors:[{name:"Test sponsor"}],year:"2020"};
  const volunteer={action:"supportVolunteer",name:"Test Volunteer",email:"volunteer@example.org",role:"games"};
  const live=async()=> (await call({action:"supportPublic"})).page;
  for(const action of ["supportAdmin","supportSave","supportPublish","supportRemove","supportHide"]){
    assert.equal((await call({action,page})).status,403);
  }
  await call({action:"create",adminSecret,date:"2020-06-02",start:"17:00",end:"18:30",location:"Frisco",capacity:14});
  const save=(action,page)=>call({action,page,adminSecret});
  assert.equal((await save("supportSave",{...page,links:{once:"javascript:void(0)"}})).status,400);
  assert.equal((await save("supportSave",{...page,sponsors:[{name:"X",logo:"data:text/html,test"}]})).status,400);
  assert.deepEqual(await live(),{zelleOnly:true});
  assert.equal((await save("supportSave",page)).published,true);
  assert.deepEqual(await live(),{zelleOnly:true});
  assert.equal((await call(volunteer)).status,404);
  const wording={en:{title:"Free soccer"},es:{title:"Fútbol gratis"}};
  const simple={...page,zelleOnly:true,wording};
  assert.equal((await save("supportSave",{...simple,wording:{en:{title:"x".repeat(801)}}})).status,400);
  await save("supportSave",simple);
  assert.deepEqual(await live(),{zelleOnly:true});
  assert.deepEqual((await call({action:"supportAdmin",adminSecret})).draft.wording,wording);
  await save("supportPublish",simple);
  assert.deepEqual(await live(),{zelleOnly:true,wording});
  assert.equal((await call(volunteer)).status,404);
  await save("supportSave",{...simple,wording:{}});
  assert.deepEqual((await live()).wording,wording);
  assert.equal((await save("supportPublish",page)).published,true);
  assert.equal((await live()).report.minutes,90);
  assert.equal((await call(volunteer)).ok,true);
  await save("supportSave",{...page,raised:12000});
  assert.equal((await live()).raised,8000);
  const admin=await call({action:"supportAdmin",adminSecret});
  assert.equal(admin.draft.raised,12000);
  assert.equal(admin.volunteers[0].email,volunteer.email);
  assert.ok(!JSON.stringify(await live()).includes(volunteer.email));
  assert.ok(!JSON.stringify(await call()).includes(volunteer.email));
  await call({action:"supportRemove",adminSecret,id:admin.volunteers[0].id});
  assert.deepEqual((await call({action:"supportAdmin",adminSecret})).volunteers,[]);
  await call({action:"supportHide",adminSecret});
  assert.equal(await live(),null);
  assert.equal((await call({action:"supportAdmin",adminSecret})).draft.raised,12000);
});

test("venue library is private and media loads separately", async t => {
  const original=process.env.SOCCER_ADMIN_SECRET;
  const adminSecret=process.env.SOCCER_ADMIN_SECRET=randomUUID();
  t.after(()=>{if(original===undefined)delete process.env.SOCCER_ADMIN_SECRET;else process.env.SOCCER_ADMIN_SECRET=original});
  const call=fixture();
  for(const action of ["adminVenues","adminVenueSave","adminVenueImages","adminVenueRemove"])
    assert.equal((await call({action})).status,403);
  const photo="data:image/jpeg;base64,/9j/AAAA";
  const data={adminSecret,action:"adminVenueSave",name:"Gym",field:"indoor",parking:"North",
    address:"Main",url:"https://example.org/map",photos:[photo],map:photo};
  assert.equal((await call({...data,url:"javascript:bad"})).status,400);
  assert.equal((await call({...data,photos:Array(4).fill(photo)})).status,400);
  const {venue}=await call(data);
  const id=venue.id;
  assert.equal(venue.photoCount,1);
  assert.equal(venue.photos,undefined);
  assert.equal((await call({adminSecret,action:"adminVenueImages",id})).map,photo);
  await call({...data,id,name:"South Gym"});
  const list=()=>call({adminSecret,action:"adminVenues"});
  assert.deepEqual((await list()).venues.map(v=>v.name),["South Gym"]);
  assert.ok(!JSON.stringify(await call()).includes("South Gym"));
  await call({adminSecret,id,action:"adminVenueRemove"});
  assert.deepEqual((await list()).venues,[]);
  assert.equal((await call({adminSecret,id,action:"adminVenueImages"})).status,404);
});

test("only explicit no-shows count, once per completed game, with reversible marks", async t => {
  const original=process.env.SOCCER_ADMIN_SECRET;
  const adminSecret=process.env.SOCCER_ADMIN_SECRET=randomUUID();
  t.after(()=>{if(original===undefined)delete process.env.SOCCER_ADMIN_SECRET;else process.env.SOCCER_ADMIN_SECRET=original});
  const records=new Map();
  for(const id of ["a","b","cancelled","future","old"]) {
    records.set("sessions/"+id,{id,date:id==="future"?"2030-12-01":"2025-12-01",
      start:"10:00",end:"12:00",status:id==="cancelled"?"cancelled":"open"});
    records.set("registrations/"+id+"/"+id,{playerId:id,status:"confirmed",name:"Pat",phone:"+19705550111",
      attended:false,createdAt:"2025",noShow:id==="cancelled"});
  }
  const handler=createAPI({now:()=>Date.parse("2026-01-01"),read:async k=>structuredClone(records.get(k)),
    save:async(k,v)=>records.set(k,v),all:async p=>[...records].filter(([k])=>k.startsWith(p)).map(([,v])=>v)});
  const call=async body=>JSON.parse((await handler({httpMethod:"POST",body:JSON.stringify({adminSecret,...body})})).body);
  const mark=(id,attended=false)=>call({action:"adminAttendance",sessionId:id,playerId:id,attended,noShow:attended===false});
  const report=async()=>(await call({action:"adminList"})).noShows;
  assert.deepEqual(await report(),[]);
  assert.ok((await mark("future")).error);
  assert.ok((await mark("cancelled")).error);
  await mark("a");await mark("b");await mark("a");
  assert.deepEqual(await report(),[{name:"Pat",games:["a","b"]}]);
  assert.equal((await call({action:"list"})).noShows,undefined);
  await mark("a",null);await mark("b",true);
  assert.deepEqual(await report(),[]);
});

test("substitutes move up first and contact reminders are private and persistent", async t => {
  const original=process.env.SOCCER_ADMIN_SECRET;
  const adminSecret=process.env.SOCCER_ADMIN_SECRET=randomUUID();
  t.after(()=>{if(original===undefined)delete process.env.SOCCER_ADMIN_SECRET;else process.env.SOCCER_ADMIN_SECRET=original});
  const call=fixture();
  const game={action:"create",adminSecret,date:"2099-12-24",start:"16:00",end:"18:00",location:"Field",capacity:16,subSpots:2};
  assert.equal((await call({...game,subSpots:15})).status,400);
  await call(game);
  const sessionId=(await call()).sessions[0].id;
  const players=Array.from({length:18},(_,i)=>({name:"Player "+i,playerId:randomUUID(),playerSecret:randomUUID(),
    action:"register",policyVersion:"player-v2",sessionId,phone:"9705550100"}));
  for(const [i,player] of players.entries()){
    const r=await call(player);
    assert.equal(r.status,i<16?"confirmed":"waitlist");
    assert.equal(r.substitute,i===14||i===15);
  }
  const pending=async()=>(await call({action:"adminList",adminSecret})).sessions[0].pending;
  assert.deepEqual(await pending(),[]);
  await call({...players[0],action:"cancel"});
  const publicGame=(await call()).sessions[0];
  assert.equal(publicGame.confirmedCount,16);
  assert.equal(publicGame.waitlistCount,1);
  assert.equal(publicGame.pending,undefined);
  assert.equal(publicGame.myMove,undefined);
  assert.equal(publicGame.confirmed.filter(p=>p.substitute).length,2);
  const personal=async i=>(await call({...players[i],action:"list"})).sessions[0];
  assert.equal((await personal(14)).myMove,"substitute");
  assert.equal((await personal(14)).mySubstitute,false);
  assert.equal((await personal(16)).myMove,"waitlist");
  assert.equal((await personal(16)).mySubstitute,true);
  const ids=await pending();
  assert.equal(ids.length,2);
  const contact={action:"adminContacted",sessionId,promotionId:ids[0]};
  assert.equal((await call(contact)).status,403);
  assert.equal((await call({...contact,adminSecret})).ok,true);
  assert.deepEqual(await pending(),[ids[1]]);
  await call({...players[16],action:"cancel"});
  assert.equal((await call({...contact,adminSecret,promotionId:ids[1]})).status,409);
  assert.equal((await pending()).length,1);
  assert.equal((await personal(17)).myMove,"waitlist");
  await call({...game,action:"update",sessionId,alert:"snow"});
  assert.deepEqual(await pending(),[]);
});

test("calendar timestamps use Denver offsets in winter and summer across UTC midnight", async t => {
  const original = process.env.SOCCER_ADMIN_SECRET;
  const adminSecret = process.env.SOCCER_ADMIN_SECRET = randomUUID();
  t.after(() => {
    if (original === undefined) delete process.env.SOCCER_ADMIN_SECRET;
    else process.env.SOCCER_ADMIN_SECRET = original;
  });
  const call = fixture();
  for (const date of ["2099-01-02","2099-07-02"]) {
    const result = await call({action:"create",adminSecret,date,start:"19:00",end:"21:00",capacity:14,location:"Frisco"});
    assert.equal(result.ok,true);
  }
  const [winter,summer] = (await call()).sessions;
  assert.equal(winter.startsAt,Date.parse("2099-01-03T02:00:00Z"));
  assert.equal(winter.endsAt,Date.parse("2099-01-03T04:00:00Z"));
  assert.equal(summer.startsAt,Date.parse("2099-07-03T01:00:00Z"));
  assert.equal(summer.endsAt,Date.parse("2099-07-03T03:00:00Z"));
});
