import {randomUUID} from "node:crypto";

function validImage(value) {
  return typeof value === "string" && value.length <= 550000 &&
    /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(value);
}

export async function venueRequest(body,{read,save,all,json}) {
  const {action,id} = body;
  if(action === "adminVenues") {
    const venues = (await all("venues/")).filter(v=>v.name)
      .sort((a,b)=>a.name.localeCompare(b.name));
    return json({venues});
  }
  if(id && !/^[a-f0-9-]{36}$/.test(id)) return json({error:"Invalid venue."},400);
  const key = "venues/"+(id || randomUUID());
  const old = id && await read(key,null);
  if((id || action !== "adminVenueSave") && !old?.name) return json({error:"Venue not found."},404);
  if(action === "adminVenueImages") return json(await read("venueMedia/"+id,{photos:[],map:""}));
  if(action === "adminVenueRemove") {
    await save(key,{deleted:true});
    await save("venueMedia/"+id,{photos:[],map:""});
    return json({ok:true});
  }
  const {photos,map,field} = body;
  const data = {id:key.slice(7),field};
  for(const [name,max] of Object.entries({name:100,address:250,parking:1000,url:1500})) {
    data[name] = String(body[name] || "").trim();
    if(data[name].length > max) return json({error:"Check venue details."},400);
  }
  if(!data.name || !["indoor","outdoor","auto"].includes(field) ||
      !Array.isArray(photos) || photos.length>3 || !photos.every(validImage) ||
      (map!=="" && !validImage(map))) return json({error:"Check venue details."},400);
  if(data.url) {
    try {
      const url = new URL(data.url);
      if(url.protocol!=="https:" || url.username || url.password) throw Error();
      data.url=url.href;
    } catch {return json({error:"Use an HTTPS map link."},400)}
  }
  data.photoCount=photos.length;
  data.hasMap=!!map;
  await save("venueMedia/"+data.id,{photos,map});
  await save(key,data);
  return json({venue:data});
}
