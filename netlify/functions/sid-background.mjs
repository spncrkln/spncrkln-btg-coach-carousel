// Runs one SID re-check. The button queues it through /api/sid; anything not queued there is ignored.
import { getSid, setSid, lookupSid } from "../lib/sid.mjs";

export default async (req) => {
  const { key } = await req.json().catch(() => ({}));
  const job = key && await getSid(key);
  if (!job || job.status !== "queued") return;
  await setSid(key, { ...job, status: "checking" });
  try {
    const result = await lookupSid(job.team, job.level);
    await setSid(key, { key, team: job.team, status: "done", checkedAt: new Date().toISOString(), ...result });
  } catch (e) {
    await setSid(key, { ...job, status: "failed", error: e.message });
  }
};
