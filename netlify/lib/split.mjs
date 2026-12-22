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

// Both hours share a short registration lock. Conditional writes also protect
// signups arriving at different function instances at the same time.
export async function registerHour(game,user,register,{read,roster,claimSplit,json}){
  const first=game.secondHourId ? game : await findFirst(game,read);
  const second=game.secondHourId ? await read("sessions/"+game.secondHourId,null) : game;
  if(!paired(first,second) || first.status!=="open" || second.status!=="open")return register();
  if(first.splitLock || second.splitLock)return json({error:stale},409);
  const key="hourLocks/"+first.id;
  const ticket={id:randomUUID(),until:Date.now()+60000};
  if(claimSplit){
    const previous=await read(key,undefined);
    if(previous?.until>Date.now() || !await claimSplit(key,previous,ticket))
      return json({error:"Another signup is in progress. Please try again."},409);
  }
  try{
    const [one,two]=await Promise.all([roster(first.id),roster(second.id)]);
    if([...one,...two].some(r=>r.playerId===user.playerId || numberFor(r)===numberFor(user)))
      return json({error:"One hour per player. Cancel your current signup before switching hours."},409);
    return await register(game.id===first.id?one:two);
  }finally{
    if(claimSplit)await claimSplit(key,ticket,{until:0});
  }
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
