import {randomUUID} from "node:crypto";
import {publicName,numberFor} from "./reviews.mjs";

const teamCapacity=14;
function firstHour(game,mid,secondId){
  return {...game,end:mid,capacity:teamCapacity,subSpots:0,secondHourId:secondId};
}

export function paired(first,second){
  return !!first && !!second && first.secondHourId===second.id && first.date===second.date &&
    first.end===second.start && first.location===second.location;
}

// All split signups and organizer moves use the same lock and live counts.
async function withHours(game,ctx,work,standalone){
  const {read,roster,claimSplit,json}=ctx;
  const first=game.secondHourId ? game : await findFirst(game,read);
  const second=game.secondHourId ? await read("sessions/"+game.secondHourId,null) : game;
  if(first?.splitLock || second?.splitLock)return json({error:stale},409);
  if(!paired(first,second)||first.status==="deleted"||second.status==="deleted")
    return standalone?standalone(game):json({error:stale},409);
  const key="hourLocks/"+first.id;
  const ticket={id:randomUUID(),until:Date.now()+60000};
  if(claimSplit){
    const previous=await read(key,undefined);
    if(previous?.until>Date.now() || !await claimSplit(key,previous,ticket))
      return json({error:"Another signup is in progress. Please try again."},409);
  }
  try{
    const hours=await Promise.all([first,second].map(async session=>{
      const records=await roster(session.id,true);
      const players=records.filter(p=>p.status==="confirmed"||p.status==="waitlist");
      const available=session.status==="open" && ctx.gameEndTimestamp(session)>ctx.now();
      const space=players.filter(p=>p.status==="confirmed").length<session.capacity;
      return {session,players,records,available,space};
    }));
    return await work(hours);
  }finally{
    if(claimSplit)await claimSplit(key,ticket,{until:0});
  }
}

const samePlayer=(a,b)=>a.playerId===b.playerId || (numberFor(a) && numberFor(a)===numberFor(b));
export function registerHour(game,user,register,ctx){
  return withHours(game,ctx,async hours=>{
    if(hours.some(h=>h.players.some(p=>samePlayer(p,user))))
      return ctx.json({error:"Already signed up. Only Josh can change your hour."},409);
    // Cancellations retain the assigned hour even when using another browser.
    const prior=hours.flatMap(h=>h.records).filter(p=>["cancelled","removed"].includes(p.status) && samePlayer(p,user))
      .sort((a,b)=>String(b.updatedAt||b.createdAt).localeCompare(String(a.updatedAt||a.createdAt)))[0];
    const open=hours.filter(h=>h.available);
    const target=prior ? open.find(h=>h.session.id===prior.sessionId) : open.find(h=>h.space)||open[0];
    if(!target)return ctx.json({error:"Your assigned hour is closed. Contact Josh."},409);
    return register(target.session,target.players);
  },register);
}

export async function moveHour(body,ctx){
  const {read,save,json,now,recordEvent,promote}=ctx;
  const game=await read("sessions/"+body.sessionId,null);
  if(!game)return json({error:stale},409);
  return withHours(game,ctx,async hours=>{
    const source=hours.find(h=>h.session.id===game.id);
    const dest=hours.find(h=>h!==source);
    const player=source.players.find(p=>p.playerId===body.playerId);
    if(!source.available || !dest.available || !player || dest.session.id!==body.toId ||
       dest.players.some(p=>samePlayer(p,player)))return json({error:stale},409);
    const supervisor=body.action==="adminAddSupervisor";
    if(supervisor && (body.swapId || player.status!=="confirmed"))return json({error:stale},409);
    if(supervisor && (!dest.space || dest.players.some(p=>p.status==="waitlist")))
      return json({error:"An open spot with no waitlist is required."},409);
    const swap=dest.players.find(p=>p.playerId===body.swapId && p.status==="confirmed");
    if(body.swapId && (!swap || player.status!=="confirmed" || source.players.some(p=>samePlayer(p,swap))))
      return json({error:stale},409);
    if(!swap && (!dest.space || dest.players.some(p=>p.status==="waitlist")))return json({error:stale},409);
    const at=new Date(now()).toISOString();
    const changes=[];
    for(const [p,to] of swap?[[player,dest],[swap,source]]:[[player,dest]]){
      const next={...p,sessionId:to.session.id,status:"confirmed",substitute:false,updatedAt:at,
        promotion:{id:randomUUID(),at,from:supervisor?"Supervisor added":"Hour changed"}};
      for(const k of ["ride","attended","attendanceUpdatedAt","noShow"])delete next[k];
      const previous=await read(regKey(next),null);
      if(previous && previous.secretHash!==p.secretHash)return json({error:stale},409);
      if(supervisor){
        next.createdAt=at;
        await save(regKey(next),next);
        await recordEvent("Supervisor added","organizer",{sessionId:game.id,toId:to.session.id,playerId:p.playerId});
        return json({ok:true});
      }
      changes.push([p,{...p,status:"moved",updatedAt:at}],[previous||{...next,status:"moved"},next]);
    }
    try{
      for(const [,value] of changes)await save(regKey(value),value);
    }catch(error){
      for(const [original] of changes)await save(regKey(original),original);
      throw error;
    }
    if(!swap && player.status==="confirmed")await promote(game.id);
    await recordEvent("Hour changed","organizer",{sessionId:game.id,toId:dest.session.id,playerId:player.playerId,swapId:swap?.playerId});
    return json({ok:true});
  });
}

async function findFirst(game,read){
  // Earlier splits stored the reverse link only in the recovery snapshot.
  const id=game.firstHourId || (await read("splitHistory/"+game.id,null))?.game?.id;
  return id ? read("sessions/"+id,null) : null;
}

const minutes=time=>Number(time.slice(0,2))*60+Number(time.slice(3));
const stale="The roster has changed. Refresh and try again.";
const unavailable="Choose an upcoming two-hour game that is open for signups.";

async function batch(items,write){
  for(let i=0;i<items.length;i+=12){
    const results=await Promise.allSettled(items.slice(i,i+12).map(write));
    const failure=results.find(x=>x.status==="rejected");
    if(failure)throw failure.reason;
  }
}

const regKey=r=>"registrations/"+r.sessionId+"/"+r.playerId;

// Publishing the second session is the commit point. Until then, the original
// registrations can be restored. Never roll back a game that accepted signups.
async function finishSplit(locked,{read,save}){
  const {splitLock,splitStarted,...game}=locked;
  const second=await read("sessions/"+splitLock,null);
  const snapshot=await read("splitHistory/"+splitLock,null);
  if(second)Object.assign(game,firstHour(game,snapshot.mid,splitLock));
  else if(snapshot)await batch(snapshot.original,r=>save(regKey(r),r));
  await save("sessions/"+game.id,game);
  return !!second;
}

// An interrupted function cannot run its catch block. Resume on the next
// dashboard visit after the original function's execution window has passed.
export async function recoverSplits(sessions,{claimSplit,now,read,save}){
  let recovered=false;
  for(const game of sessions){
    if(!game.splitLock || now()-game.splitStarted<120000)continue;
    const locked={...game,splitStarted:now()};
    if(claimSplit && !await claimSplit("sessions/"+game.id,game,locked))continue;
    await finishSplit(locked,{read,save});
    recovered=true;
  }
  return recovered;
}

export async function splitGame(body,{read,save,roster,hash,json,now,mountainTimestamp,recordEvent,claimSplit}){
  const id=body.sessionId;
  if(typeof id!=="string" || !/^[\w-]+$/.test(id))return json({error:unavailable},400);
  const key="sessions/"+id;
  const game=await read(key,null);
  if(game?.status!=="open" || game.splitLock || minutes(game.end)-minutes(game.start)!==120 ||
    mountainTimestamp(game.date,game.start)<=now())return json({error:unavailable},409);
  const mid=String(Number(game.start.slice(0,2))+1).padStart(2,"0")+game.start.slice(2);
  const original=await roster(id);
  const version=hash(JSON.stringify(["7v7",game,original]));
  const ordered=[...original.filter(r=>r.status==="confirmed"),...original.filter(r=>r.status==="waitlist")];
  const groups=[[],[]],phones=new Set(),duplicates=[];
  let i=0;
  for(const r of ordered){
    const phone=numberFor(r);
    if(phone && phones.has(phone)){duplicates.push(r);continue}
    if(phone)phones.add(phone);
    // Overflow from the original two-hour booking gets first-hour priority.
    const waiting=i>=2*teamCapacity;
    const hour=i<teamCapacity || waiting ? 0 : 1;
    groups[hour].push({r,role:waiting?"waitlist":"confirmed"});
    i++;
  }
  if(body.action==="adminSplitPreview"){
    return json({version,duplicates:duplicates.length,date:game.date,location:game.location,capacity:teamCapacity,
      groups:groups.map((group,i)=>({start:i?mid:game.start,end:i?game.end:mid,
        players:group.map(({r,role})=>({name:publicName(r.name),role,fromWaitlist:r.status==="waitlist"}))}))});
  }
  if(body.version!==version)return json({error:stale},409);
  const secondId=randomUUID();
  const locked={...game,splitLock:secondId,splitStarted:now()};
  if(claimSplit){
    if(!await claimSplit(key,game,locked))return json({error:stale},409);
  }else await save(key,locked);

  const at=new Date(now()).toISOString();
  const second={...game,firstHourId:id,start:mid,id:secondId,createdAt:at,capacity:teamCapacity,subSpots:0};
  delete second.secondHourId;
  const first=firstHour(game,mid,secondId);
  const writes=duplicates.map(r=>({...r,status:"duplicate",updatedAt:at}));
  for(const [index,group] of groups.entries()){
    for(const {r,role} of group){
      const status=role;
      const next={...r,sessionId:index?secondId:id,status,substitute:false,updatedAt:at};
      delete next.ride;
      next.promotion={id:randomUUID(),at,from:r.status==="waitlist" && status==="confirmed"?"waitlist":"Game split"};
      if(index)writes.push({...r,status:"moved",updatedAt:at});
      writes.push(next);
    }
  }

  try{
    const latest=await roster(id);
    if(hash(JSON.stringify(["7v7",game,latest]))!==version || mountainTimestamp(game.date,game.start)<=now()){
      await save(key,game);
      return json({error:stale},409);
    }
    // Keep the original roster for recovery if the hosting process is interrupted.
    await save("splitHistory/"+secondId,{game,original,at,mid});
    await batch(writes,r=>save(regKey(r),r));
    await save("sessions/"+secondId,second);
    await save(key,first);
  }catch(error){
    if(!await finishSplit(locked,{read,save}))throw error;
  }
  await recordEvent("Game split","organizer",{sessionId:id,secondId,date:game.date,mid});
  return json({ok:true,secondId});
}
