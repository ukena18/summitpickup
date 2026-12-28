// Strip contact information and extra names before any player-facing response.
export function publicName(value) {
  const parts=String(value||"").normalize("NFC").trim().split(/\s+/);
  const first=parts[0];
  if(!/^\p{L}[\p{L}\p{M}'’\-]*$/u.test(first))return "Player";
  const initial=parts.length>1 && parts.at(-1).match(/^\p{L}/u);
  return initial ? first+" "+initial[0].toUpperCase()+"." : first;
}

// Registrations already use international format. Also recognize older US numbers.
export function numberFor(r){
  const raw=String(r.identityPhone||r.phone||"").trim();
  const digits=raw.replace(/\D/g,"");
  if(!/^\d{7,15}$/.test(digits))return "";
  return !raw.startsWith("+") && digits.length===10 ? "1"+digits : digits;
}

export function reviewKeys(gameId,r,hash){
  const legacy=hash(JSON.stringify([gameId,r.playerId]));
  const phone=numberFor(r);
  return phone ? [hash(JSON.stringify([gameId,"phone",phone])),legacy] : [legacy];
}

// A current confirmed booking can identify a returning player. Only completed,
// attended games are review targets. Never use a phone supplied in a review request.
export function reviewMatches(sessions,registrations,body,{hash,eq,gameEndTimestamp,owns},instant){
  const matches=new Map();
  if(!body.playerId || !body.playerSecret)return matches;
  const open=new Map(sessions.filter(g=>g.status==="open").map(g=>[g.id,gameEndTimestamp(g)]));
  const confirmed=registrations.filter(r=>open.has(r.sessionId) && r.status==="confirmed" && !r.noShow);
  const secret=hash(body.playerSecret);
  const owned=new Set(confirmed.filter(owns || (r=>r.playerId===body.playerId && eq(r.secretHash,secret))));
  const identity=r=>JSON.stringify([numberFor(r),publicName(r.name).toLowerCase()]);
  const known=new Set();
  for(const r of owned){
    if(numberFor(r) && (open.get(r.sessionId)>instant || r.attended===true))known.add(identity(r));
  }
  for(const r of confirmed){
    if(!(open.get(r.sessionId)<=instant) || r.attended!==true)continue;
    if(owned.has(r) || (!matches.has(r.sessionId) && known.has(identity(r))))matches.set(r.sessionId,r);
  }
  return matches;
}

// Stable profile slots bound concurrent submissions to the same available position.
const limit=5;
export function reviewSlots(profile,hash){
  return Array.from({length:limit},(_,i)=>hash(JSON.stringify(["profile-review",profile.id,i])));
}

export async function reviewRequest(body,{admin,profile,claimSplit,json,all,read,save,hash,eq,now,gameEndTimestamp,owns}) {
  const {action}=body;
  if(action.startsWith("admin") && !admin)return json({error:"Incorrect admin password."},403);
  if(action==="adminReviewStatus"){
    const {id,status}=body;
    if(!/^[a-f0-9]{64}$/.test(id)||!["published","hidden"].includes(status))
      return json({error:"Invalid review."},400);
    const review=await read("reviews/"+id,null);
    if(!review)return json({error:"Invalid review."},404);
    review.status=status;
    await save("reviews/"+id,review);
    return json({ok:true});
  }
  if(action==="publicReviews" || action==="adminReviews"){
    const records=(await all("reviews/")).sort((a,b)=>b.created.localeCompare(a.created));
    if(action==="adminReviews")return json({reviews:records});
    return json({reviews:records.filter(r=>r.status==="published")
      .map(r=>({name:publicName(r.name),rating:r.rating,comment:r.comment}))});
  }
  const {playerId,playerSecret}=body;
  const denied=()=>json({error:"Sign in after attendance is confirmed."},403);
  if(typeof playerId!=="string" || !playerId || playerId.length>100 || playerId.includes("/") ||
      typeof playerSecret!=="string" || !playerSecret)return denied();
  const instant=now();
  const sessions=await all("sessions/");
  const players=await all("registrations/");
  const matches=reviewMatches(sessions,players,body,{hash,eq,gameEndTimestamp,owns},instant);
  if(!profile && !matches.size)return action==="reviewGames"?json({games:[]}):denied();

  const records=await all("reviews/");
  const slots=profile?reviewSlots(profile,hash):[];
  const legacy=new Set(profile?players.filter(owns).flatMap(r=>reviewKeys(r.sessionId,r,hash)):[]);
  const mine=profile?records.filter(r=>r.ownerId ? r.ownerId===profile.id :
    legacy.has(r.id) || (numberFor(r) && numberFor(r)===numberFor(profile))):[];
  const reviewed=new Set(records.map(r=>r.id));
  for(const review of mine)if(review.sessionId)reviewed.add(reviewKeys(review.sessionId,profile,hash)[0]);
  // Count earlier browser-keyed reviews against the phone limit too.
  for(const r of players){
    const [key,legacy]=reviewKeys(r.sessionId,r,hash);
    if(legacy && reviewed.has(legacy))reviewed.add(key);
  }
  if(action==="reviewGames"){
    const games=[];
    sessions.sort((a,b)=>(b.date+b.start).localeCompare(a.date+a.start));
    for(const g of sessions){
      const r=matches.get(g.id);
      if(!r || reviewed.has(reviewKeys(g.id,r,hash)[0]))continue;
      games.push({id:g.id,date:g.date,start:g.start,location:g.location,name:publicName(r.name)});
    }
    if(!profile)return json({games});
    return json({games,canCreate:mine.length<limit,name:publicName(profile.name),
      mine:mine.map(({id,comment,rating,status})=>({id,comment,rating,status}))});
  }
  const {sessionId,rating}=body;
  const game=sessions.find(g=>g.id===sessionId);
  const r=matches.get(sessionId);
  const previous=profile && mine.find(item=>item.id===body.reviewId);
  if(body.reviewId!=null && !previous)return json({error:"Invalid review."},403);
  if(!previous && mine.length>=limit)return json({error:"Please edit an existing review."},409);
  if(!previous && (!profile || sessionId) && (!game || !r))return denied();
  if(!previous && r && reviewed.has(reviewKeys(sessionId,r,hash)[0]))return json({error:"You already reviewed this game."},409);
  const comment=typeof body.comment==="string"?body.comment.trim():"";
  if(!Number.isInteger(rating)||rating<1||rating>5||!comment||comment.length>600)
    return json({error:"Choose 1 to 5 stars and write up to 600 characters."},400);
  if(/@|(?:\p{N}[\s()+.\-]*){7}|https?:\/\/|www\./iu.test(comment.normalize("NFKC")))
    return json({error:"Remove contact details and links before submitting."},400);
  const id=previous?.id || (profile?slots[mine.length]:reviewKeys(sessionId,r,hash)[0]);
  const author=profile||r;
  const review={
    ...(previous||{id,sessionId:game?.id||"",date:game?.date||"",start:game?.start||"",
      location:game?.location||"",created:new Date(instant).toISOString(),status:"published"}),
    ...(profile?{ownerId:profile.id}:{}),name:author.name,phone:author.phone||"",rating,comment
  };
  if(claimSplit){
    if(!await claimSplit("reviews/"+id,previous||null,review))
      return json({error:"Reopen reviews and try again."},409);
  }else await save("reviews/"+id,review);
  return json({ok:true,status:review.status});
}
