import { getStore } from "@netlify/blobs";
import { backupStatus, snapshot } from "./backups.mjs";

export function backupService() {
  const source = getStore({name:"summit-soccer-data",consistency:"strong"});
  const vault = getStore({name:"summit-soccer-backups",consistency:"strong"});
  return {
    status: () => backupStatus(vault),
    run: (kind:"daily"|"manual") => snapshot(source,vault,kind),
  };
}

// Site-wide JSON object store. Unlike files bundled in a deploy, these values
// survive function restarts and future production deployments.
// Strong reads reduce stale roster views after a booking or cancellation.
export function repository(store = getStore({ name: "summit-soccer-data", consistency: "strong" })) {
  return {
    async claimSplit(key: string, expected: unknown, locked: unknown) {
      const current = await store.getWithMetadata(key, { type: "json", consistency: "strong" });
      if (!current && expected == null) {
        const result = await store.setJSON(key, locked, { onlyIfNew: true });
        return result.modified;
      }
      if (!current || JSON.stringify(current.data) !== JSON.stringify(expected)) return false;
      const result = await store.setJSON(key, locked, { onlyIfMatch: current.etag });
      return result.modified;
    },
    async read(key: string, fallback: any) {
      const value = await store.get(key, { type: "json", consistency: "strong" });
      return value ?? fallback;
    },
    async save(key: string, value: any) {
      await store.setJSON(key, value);
    },
    async all(prefix: string) {
      const entries: any[] = [];
      for await (const page of store.list({ prefix, paginate: true })) {
        for (let i=0; i<page.blobs.length; i+=12) {
          const batch = await Promise.all(page.blobs.slice(i,i+12).map(entry =>
            store.get(entry.key, { type: "json", consistency: "strong" })));
          entries.push(...batch.filter(v=>v!==null));
        }
      }
      return entries;
    },
  };
}
