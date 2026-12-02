import { db } from "../src/lib/db.js";
const d = db();
const p = await d.agentAction.findFirst({ where: { agent: "PROBE", action: "agents.pause" }, orderBy: { createdAt: "desc" } });
console.log("PROBE said:", p?.reason, p?.createdAt.toISOString());
const since = new Date(Date.now() - 30 * 3600_000);
const snaps = await d.snap.findMany({ where: { createdAt: { gte: since }, verdict: { not: null } }, select: { verdict: true, deviceId: true, memberId: true, householdId: true, nrn: true, createdAt: true } });
const reviewer = await d.member.findMany({ where: { isReviewer: true }, select: { id: true, householdId: true } });
const revIds = new Set(reviewer.map((r) => r.id));
const revHh = new Set(reviewer.map((r) => r.householdId));
const bucket = (s: (typeof snaps)[number]) =>
  (s.deviceId ?? "").startsWith("loadtest-") ? "load test" :
  (s.memberId && revIds.has(s.memberId)) || (s.householdId && revHh.has(s.householdId)) ? "reviewer account" :
  /^(e2e-|liveask-|emulator-|device-test)/.test(s.deviceId ?? "") ? "e2e devices" :
  ["A4-8550", "A4-6921", "A4-7933", "Z9-0000417", "B4-4561", "04-6810", "B4-6718", "Z7-4040"].includes(s.nrn ?? "") ? "test packs (fixture numbers)" : "everything else";
const t: Record<string, Record<string, number>> = {};
for (const s of snaps) { const b = bucket(s); t[b] ??= { green: 0, amber: 0, red: 0 }; t[b][s.verdict!] = (t[b][s.verdict!] ?? 0) + 1; }
console.log(t);
const base = await d.snap.findMany({ where: { createdAt: { gte: new Date(Date.now() - 29 * 86_400_000), lt: new Date(Date.now() - 86_400_000) }, verdict: { not: null } }, select: { verdict: true, deviceId: true, memberId: true, householdId: true, nrn: true, createdAt: true } });
const tb: Record<string, Record<string, number>> = {};
for (const s of base) { const b = bucket(s); tb[b] ??= { green: 0, amber: 0, red: 0 }; tb[b][s.verdict!] = (tb[b][s.verdict!] ?? 0) + 1; }
console.log("base 28 days", tb);
console.log("reviewers", reviewer.length, "deleted loadtest snaps already: yes");
process.exit(0);
