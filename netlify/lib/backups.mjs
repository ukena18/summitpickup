import { gzipSync, gunzipSync } from "node:zlib";
import { randomUUID } from "node:crypto";

async function entries(store,prefix="") {
  const result=[];
  for await (const page of store.list({prefix,paginate:true})) result.push(...page.blobs);
  return result;
}

async function history(store) {
  return (await entries(store,"snapshots/")).map(b=>b.key)
    .filter(k=>/^snapshots\/\d{4}-\d\d-\d\dT[\d:.]+Z-(daily|manual)-[a-f0-9-]+\.json\.gz$/.test(k))
    .sort().reverse();
}

export async function backupStatus(store) {
  const keys=await history(store);
  return {
    latest:keys[0]?.slice(10,34) || null,
    daily:keys.find(k=>k.includes("-daily-"))?.slice(10,34) || null,
    count:keys.length
  };
}

// Each archive stands alone. Reuse unchanged values to limit reads on long histories.
export async function snapshot(source,store,kind="daily",time=new Date()) {
  const keys=await history(store);
  let cached=new Map();
  if(keys.length){
    try {
      const previous=await store.get(keys[0],{type:"arrayBuffer"});
      const data=JSON.parse(gunzipSync(new Uint8Array(previous)).toString());
      cached=new Map(data.records.map(r=>[r.key,r]));
    } catch {
      // Missing or damaged archive: read everything from the live store.
    }
  }
  const records=[];
  const blobs=await entries(source);
  if(!blobs.length) throw Error("No source records");
  for(let i=0;i<blobs.length;i+=16){
    const batch=await Promise.all(blobs.slice(i,i+16).map(async({key,etag})=>{
      const old=cached.get(key);
      if(etag && old?.etag===etag)return old;
      const value=await source.get(key,{type:"json"});
      if(value==null)throw Error("Source changed during backup");
      return {key,etag,value};
    }));
    records.push(...batch);
  }
  const created=time.toISOString();
  const name="snapshots/"+created+"-"+kind+"-"+randomUUID()+".json.gz";
  const bytes=gzipSync(JSON.stringify({version:1,created,records}));
  await store.set(name,bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
  try {
    const saved=await store.get(name,{type:"arrayBuffer"});
    if(!saved || !bytes.equals(new Uint8Array(saved))) throw Error("Backup verification failed");
  } catch (error) {
    await store.delete(name);
    throw error;
  }
  // Prune only after verifying a replacement. Manual saves never displace nightly copies.
  const same=(await history(store)).filter(k=>k.includes("-"+kind+"-"));
  await Promise.all(same.slice(kind==="daily"?30:1).map(k=>store.delete(k)));
  return backupStatus(store);
}
