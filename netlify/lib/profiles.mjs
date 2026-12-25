import {randomUUID,scrypt} from "node:crypto";
import {promisify} from "node:util";
const derive=promisify(scrypt);
const pinHash=async(pin,salt)=>(await derive(pin,salt,32)).toString("hex");

export function normalizePhone(value){
  const raw=typeof value==="string"?value.trim():"";
  if(raw.length>40 || !/^\+?[0-9() .-]+$/.test(raw))return "";
  const digits=raw.replace(/\D/g,"");
  if(raw.startsWith("+"))return /^(?:1\d{10}|[2-9]\d{7,14})$/.test(digits)?"+"+digits:"";
  return /^\d{10}$/.test(digits)?"+1"+digits:/^1\d{10}$/.test(digits)?"+"+digits:"";
}

export const profileId=(phone,hash)=>"pin-"+hash(phone);
export const profileKey=id=>"profiles/"+id;
const credentials=p=>({name:p.name,phone:p.phone});
// The original phone identifies legacy records. Contact numbers can change independently.
export const historyPhone=r=>normalizePhone(r.identityPhone||r.phone);
const tokenMatches=(p,secret,{eq,hash,now})=>p?.sessions?.some(s=>s.until>now() && eq(s.digest,hash(secret)));
async function lookup(phone,{read,hash}){
  const entry=await read(profileKey(profileId(phone,hash)),null);
  return entry?.redirect?read(profileKey(entry.redirect),null):entry;
}
export async function authenticate(body,ctx){
  if(!/^pin-[a-f0-9]{64}$/.test(body.playerId))return null;
  const p=await ctx.read(profileKey(body.playerId),null);
  return tokenMatches(p,body.playerSecret,ctx)?p:null;
}

export async function profiles(body,ctx){
  const {admin,read,all,save,claimSplit,json,eq,hash,now,recordEvent}=ctx;
  const {action,pin}=body;
  if(action.startsWith("admin")&&!admin)return json({error:"Incorrect admin password."},403);
  const changed=()=>json({error:"Please try again."},409);
  async function update(key,old,next){
    if(claimSplit)return claimSplit(key,old,next);
    await save(key,next);return true;
  }
  if(action==="playerLogout"){
    const p=await authenticate(body,ctx);
    if(p && !await update(profileKey(p.id),p,{...p,sessions:p.sessions.filter(s=>s.digest!==hash(body.playerSecret))}))return changed();
    return json({ok:true});
  }
  if(action==="adminProfiles"){
    const people=new Map();
    for(const r of await all("registrations/")){
      const phone=historyPhone(r);
      if(phone)people.set(phone,{phone,name:r.name,active:false});
    }
    for(const p of await all("profiles/")){
      if(!p.redirect)people.set(historyPhone(p),{...credentials(p),active:!!p.pinHash});
    }
    return json({players:[...people.values()].sort((a,b)=>a.name.localeCompare(b.name))});
  }
  const changing=action==="playerChangePin";
  const editing=changing || action==="playerRename";
  let account=editing?await authenticate(body,ctx):null;
  if(editing && !account)return json({error:"Sign in again to access your games.",expired:true},401);
  const adminEdit=action==="adminEditProfile";
  if(adminEdit || action==="playerRename"){
    const name=typeof body.name==="string"?body.name.trim().replace(/\s+/g," "):"";
    if(name.length<2 || name.length>100)return json({error:"Enter at least two characters."},400);
    const phone=adminEdit?normalizePhone(body.phone):account.phone;
    const source=adminEdit?normalizePhone(body.originalPhone):account.phone;
    if(!source||!phone)return json({error:"Enter a 10-digit US number, or include + and the country code."},400);
    if(adminEdit)account=await lookup(source,ctx);
    if(account && source!==account.phone)return changed();
    const id=account?.id||profileId(source,hash);
    const original=account?historyPhone(account):source;
    const numberChanged=source!==phone;
    const conflict=()=>json({error:"That number belongs to another player."},409);
    const destination=profileKey(profileId(phone,hash));
    const reservation=numberChanged?await read(destination,null):null;
    if(reservation && (reservation.redirect||reservation.id)!==id)return conflict();
    if(!account || numberChanged){
      const records=await all("registrations/");
      if(!account && !records.some(r=>historyPhone(r)===source))return changed();
      if(records.some(r=>normalizePhone(r.phone)===phone && historyPhone(r)!==original))return conflict();
    }
    const upcoming=(await all("sessions/")).filter(game=>game.status==="open" &&
      ctx.mountainTimestamp(game.date,game.end)>now());
    const bookings=[];
    for(const game of upcoming){
      for(const r of await ctx.roster(game.id)){
        if(historyPhone(r)!==original)continue;
        const nextName=ctx.mountainTimestamp(game.date,game.start)>now()?name:r.name;
        if(r.name===nextName && normalizePhone(r.phone)===phone)continue;
        if(game.splitLock)return changed();
        bookings.push([r,{...r,name:nextName,phone,identityPhone:original}]);
      }
    }
    // Reserve the login key before updating the account. Old aliases cannot log in.
    if(numberChanged && !reservation && !await update(destination,null,{redirect:id}))return conflict();
    const next={...account,id,name,phone,identityPhone:original};
    if(!await update(profileKey(id),account,next))return changed();
    for(const [r,updated] of bookings){
      // A simultaneous cancellation or roster move must never be overwritten.
      if(!await update(ctx.registrationKey(r.sessionId,r.playerId),r,updated))return changed();
    }
    if(adminEdit){
      await recordEvent("Player profile edited","organizer",{playerId:id,numberChanged});
      return json({player:{name,phone,active:!!next.pinHash}});
    }
    return json({name});
  }
  const phone=account?.phone||normalizePhone(body.phone);
  if(!phone)return json({error:"Enter a 10-digit US number, or include + and the country code."},400);
  if(typeof pin!=="string" || !/^\d{4}$/.test(pin))return json({error:"Enter a four-digit PIN."},400);
  const previous=account||await lookup(phone,ctx);
  if(previous && previous.phone!==phone)return json({error:"Check your phone number and PIN."},403);
  const id=previous?.id||profileId(phone,hash), key=profileKey(id);
  const reset=action==="adminResetPin";
  let p;
  if(action==="playerLogin" || changing){
    const denied=()=>json({error:changing?"Check your current PIN.":"Check your phone number and PIN."},403);
    if(!previous?.pinHash)return denied();
    const instant=now();
    const throttled=()=>json({error:"Too many attempts. Try again in 15 minutes."},429);
    if(previous.lockedUntil>instant)return throttled();
    if(!eq(previous.pinHash,await pinHash(pin,previous.salt))){
      const failures=(previous.lockedUntil?0:previous.failures||0)+1;
      const lockedUntil=failures>=5?instant+900000:0;
      if(!await update(key,previous,{...previous,failures,lockedUntil}))return changed();
      return lockedUntil?throttled():denied();
    }
    p={...previous,failures:0,lockedUntil:0};
    if(changing){
      if(typeof body.newPin!=="string" || !/^\d{4}$/.test(body.newPin))
        return json({error:"Enter a four-digit PIN."},400);
      if(body.newPin===pin)return json({error:"Choose a different PIN."},400);
      p.salt=randomUUID();
      p.pinHash=await pinHash(body.newPin,p.salt);
      p.sessions=p.sessions.filter(s=>s.digest===hash(body.playerSecret));
      if(!await update(key,previous,p))return changed();
      return json({ok:true});
    }
  }else{
    if(previous?.pinHash&&!reset)return json({error:"This number has a profile. Sign in or ask Josh to reset your PIN."},409);
    const original=previous?historyPhone(previous):phone;
    const old=previous?.pinHash?[]:(await all("registrations/")).filter(r=>historyPhone(r)===original);
    if(!reset && old.length && !old.some(r=>body.playerSecret && !r.playerId.startsWith("pin-") && r.playerId===body.playerId && eq(r.secretHash,hash(body.playerSecret))))
      return json({error:"Use your original signup browser or ask Josh to set your PIN."},409);
    const name=reset?(previous?.name||old.at(-1)?.name):body.name;
    if(typeof name!=="string"||name.trim().length<2||name.length>100)return json({error:"Enter at least two characters."},400);
    const salt=randomUUID();
    p={id,name:name.trim(),phone,identityPhone:original,salt,pinHash:await pinHash(pin,salt),sessions:[]};
  }
  if(reset){
    if(!await update(key,previous,p))return changed();
    await recordEvent("Player PIN reset","organizer",{playerId:id});
    return json({ok:true});
  }
  const secret=randomUUID()+randomUUID();
  p.sessions=[...p.sessions.filter(s=>s.until>now()).slice(-9),{digest:hash(secret),until:now()+30*86400000}];
  if(!await update(key,previous,p))return changed();
  return json({identity:{id,secret,...credentials(p),profile:true}});
}
