// Strip contact information and extra names before any player-facing response.
export function publicName(value) {
  const parts=String(value||"").normalize("NFC").trim().split(/\s+/);
  const first=parts[0];
  if(!/^\p{L}[\p{L}\p{M}'’\-]*$/u.test(first))return "Player";
  const initial=parts.length>1 && parts.at(-1).match(/^\p{L}/u);
  return initial ? first+" "+initial[0].toUpperCase()+"." : first;
}

export async function reviewRequest(body,{admin,json,all,read,save,hash,eq,now,gameEndTimestamp}) {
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
  const denied=()=>json({error:"Use the browser you registered with after attendance is confirmed."},403);
  if(typeof playerId!=="string" || !playerId || playerId.length>100 || playerId.includes("/") ||
      typeof playerSecret!=="string" || !playerSecret)return denied();
  const instant=now();
  const eligible=async game=>{
    if(game?.status!=="open" || gameEndTimestamp(game)>instant)return null;
    const r=await read("registrations/"+game.id+"/"+playerId,null);
    if(r?.status!=="confirmed" || r.attended!==true || !eq(r.secretHash,hash(playerSecret)))return null;
    const id=hash(JSON.stringify([game.id,playerId]));
    const existing=await read("reviews/"+id,null);
    return {r,id,existing};
  };
  if(action==="reviewGames"){
    const games=[];
    const sessions=(await all("sessions/")).sort((a,b)=>(b.date+b.start).localeCompare(a.date+a.start));
    for(let i=0;i<sessions.length;i+=12){
      const page=await Promise.all(sessions.slice(i,i+12).map(async g=>{
        const result=await eligible(g);
        if(!result || result.existing)return null;
        return {id:g.id,date:g.date,start:g.start,location:g.location,name:publicName(result.r.name)};
      }));
      games.push(...page.filter(Boolean));
    }
    return json({games});
  }
  const {sessionId,rating}=body;
  if(typeof sessionId!=="string" || !sessionId || sessionId.includes("/"))return denied();
  const game=await read("sessions/"+sessionId,null);
  const match=await eligible(game);
  if(!match)return denied();
  const {id,r,existing}=match;
  if(existing)return json({error:"You already reviewed this game."},409);
  const comment=typeof body.comment==="string"?body.comment.trim():"";
  if(!Number.isInteger(rating)||rating<1||rating>5||!comment||comment.length>600)
    return json({error:"Choose 1 to 5 stars and write up to 600 characters."},400);
  if(/@|(?:\p{N}[\s()+.\-]*){7}|https?:\/\/|www\./iu.test(comment.normalize("NFKC")))
    return json({error:"Remove contact details and links before submitting."},400);
  await save("reviews/"+id,{id,name:r.name,phone:r.phone||"",rating,comment,
    date:game.date,start:game.start,location:game.location,created:new Date(instant).toISOString(),status:"pending"});
  return json({ok:true});
}
