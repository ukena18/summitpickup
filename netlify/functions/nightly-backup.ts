import { backupService } from "../lib/repository.js";

export default async function handler() {
  await backupService().run("daily");
  return new Response(null,{status:204});
}

// 2 AM MST / 3 AM MDT
export const config = { schedule: "0 9 * * *" };
