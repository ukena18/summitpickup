import { createHash } from "node:crypto";

const key = "support/page";
const roles = ["games","equipment","outreach"];
const funds = ["once","monthly","game","equipment","rental"];
const clean = (s, limit) => typeof s === "string" && s.trim().length <= limit ? s.trim() : "";
const validAmount = x => Number.isSafeInteger(x) && x >= 0 && x <= 99999999999;
function validLink(s) {
  if (!s) return true;
  try {
    const url = new URL(s);
    return url.protocol === "https:" && !url.username && !url.password && s.length <= 2048;
  } catch { return false; }
}
function validate(input) {
  if (!input || !validAmount(input.goal) || !validAmount(input.raised) ||
      !Array.isArray(input.sponsors) || input.sponsors.length > 8) return null;
  const links = {};
  for (const name of funds) {
    const url = input.links?.[name] ?? "";
    if (typeof url !== "string" || !validLink(url)) return null;
    links[name] = url;
  }
  const sponsors = [];
  for (const item of input.sponsors) {
    const name = clean(item?.name,80), logo = item?.logo ?? "";
    if (!name || typeof logo !== "string" || logo.length > 280000 ||
        (logo && !/^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/.test(logo))) return null;
    sponsors.push({name,logo});
  }
  const page={goal:input.goal,raised:input.raised,links,sponsors};
  if(input.zelleOnly===true)page.zelleOnly=true;
  if(input.wording!=null){
    page.wording={};
    for(const lang of ['en','es','de']){
      const copy={};
      for(const field of ["title","intro","donate","instructions","check","tax","status","receipt","thanks"]){
        const value=input.wording[lang]?.[field];
        if(value==null)continue;
        if(!clean(value,800))return null;
        copy[field]=value.trim();
      }
      if(Object.keys(copy).length)page.wording[lang]=copy;
    }
  }
  return page;
}

export async function supportRequest(body,{read,save,all,admin,json,annual}) {
  const action = body.action;
  if (action !== "supportPublic" && action !== "supportVolunteer" && !admin)
    return json({error:"Incorrect admin password."},403);
  const state = await read(key,{draft:null,live:null});
  // The public donation card contains no draft, volunteer or sponsor data.
  const publicPage=()=>state.hidden ? null : state.live?.zelleOnly ? {zelleOnly:true,wording:state.live.wording} : state.live || {zelleOnly:true};
  if (action === "supportPublic") return json({page:publicPage()});
  if (action === "supportVolunteer") {
    if (!state.live || state.live.zelleOnly) return json({error:"Support page unavailable."},404);
    const name = clean(body.name,80), email = clean(body.email,200).toLowerCase();
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !roles.includes(body.role))
      return json({error:"Check your name and email."},400);
    // One entry per email. Volunteer records never form part of a published page.
    const id = createHash("sha256").update(email).digest("hex");
    await save("volunteers/"+id,{id,name,email,role:body.role,at:new Date().toISOString()});
    return json({ok:true});
  }
  if (action === "supportAdmin") {
    const volunteers = (await all("volunteers/")).filter(v=>v?.email).sort((a,b)=>b.at.localeCompare(a.at));
    return json({draft:state.draft,published:!!publicPage(),extras:!!state.live && !state.live.zelleOnly,volunteers});
  }
  if (action === "supportRemove" && /^[a-f0-9]{64}$/.test(body.id)) {
    await save("volunteers/"+body.id,{removed:true});
    return json({ok:true});
  }
  if (action === "supportHide") {
    state.live = null;
    state.hidden = true;
  } else if (action === "supportSave" || action === "supportPublish") {
    const page = validate(body.page);
    if (!page) return json({error:"Check amounts, secure links and sponsor logos."},400);
    if (body.page.year) {
      const year = body.page.year;
      const totals = /^\d{4}$/.test(year) && await annual(year);
      if (!totals) return json({error:"Report unavailable."},400);
      const {games,minutes,visits,tracked,unique} = totals;
      page.report = {year,games,minutes,visits,tracked,unique};
    }
    state.draft = page;
    if (action === "supportPublish") { state.live = page; state.hidden = false; }
  } else return json({error:"Unknown action."},400);
  await save(key,state);
  return json({draft:state.draft,published:!!publicPage()});
}
