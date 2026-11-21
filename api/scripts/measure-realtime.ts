// Measures how real-time Kabinet is, against the live system.
//   SQL_SERVER=... KEY_VAULT_URL=... NOTIFICATION_HUB_NAME=kabinet FUNC_KEY=... tsx scripts/measure-realtime.ts [snaps|alert|all]
// snaps: snap to verdict p50 and p95 from the deployed API (anonymous checks of the fixture packs).
// alert: a short-lived timing alert on a pack the Play reviewer account holds. The deployed function
//        triages it (auto-approve), matches it and pushes to the reviewer's phone. The alert is then
//        retracted and deleted, and the pack goes back to its earlier verdict.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { db } from "../src/lib/db.js";
import { getSecret } from "../src/lib/azure.js";
import { hmac } from "../src/lib/crypto.js";
import { retractAlert } from "../src/lib/alertActions.js";
import { configureSenders } from "../src/lib/senders.js";

const BASE = process.env.BASE ?? "https://<web-app-host>";
const FUNC = process.env.FUNC_URL ?? "https://<function-app-host>";
const here = dirname(fileURLToPath(import.meta.url));
const fx = (f: string) => readFileSync(join(here, "..", "test", "fixtures", "packs", f));
const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};

async function snaps(n: number) {
  const rows: { file: string; readMs: number; confirmMs: number; totalMs: number; verdict: string }[] = [];
  for (let i = 0; i < n; i++) {
    const file = i % 2 ? "amber-front.png" : "green-front.png";
    const headers = { "x-device-id": `timing-${Date.now()}-${i}` };
    const f = new FormData();
    f.append("front", new Blob([new Uint8Array(fx(file))], { type: "image/png" }), file);
    const t0 = Date.now();
    const s = await fetch(`${BASE}/api/snaps`, { method: "POST", headers, body: f }).then((r) => r.json() as Promise<any>);
    const t1 = Date.now();
    const v = (k: string) => s.fields[k].value;
    const fields = { name: v("name"), activeIngredients: v("activeIngredients"), strength: v("strength"), form: v("form"), nrn: v("nrn"), batch: v("batch"), manufactureDate: v("manufactureDate"), expiryDate: v("expiryDate") };
    const c = await fetch(`${BASE}/api/snaps/${s.snapId}/confirm`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ fields, personId: null, lang: "en" }) }).then((r) => r.json() as Promise<any>);
    const t2 = Date.now();
    rows.push({ file, readMs: t1 - t0, confirmMs: t2 - t1, totalMs: t2 - t0, verdict: c.verdict });
  }
  const col = (k: "readMs" | "confirmMs" | "totalMs") => ({ p50: pct(rows.map((r) => r[k]), 50), p95: pct(rows.map((r) => r[k]), 95) });
  return { n, read: col("readMs"), confirm: col("confirmMs"), total: col("totalMs"), verdicts: rows.map((r) => r.verdict) };
}

async function alert() {
  configureSenders();
  const d = db();
  const email = (await getSecret("reviewer-email")).toLowerCase();
  const member = await d.member.findUnique({ where: { identityHash: await hmac("otp-pepper", `email:${email}`) } });
  if (!member) throw new Error("reviewer account not found; run the emulator test first");
  const pack = await d.pack.findFirst({ where: { householdId: member.householdId, deletedAt: null, nrn: { not: null }, productId: { not: null } }, orderBy: { addedAt: "desc" } });
  if (!pack?.nrn) throw new Error("reviewer has no saved pack with a Greenbook NAFDAC number");
  const before = { verdict: pack.verdict, reasons: pack.verdictReasons };
  const prefs = member.notifyPrefs;
  // Push only for this test: the reviewer mailbox is not monitored.
  await d.member.update({ where: { id: member.id }, data: { notifyPrefs: JSON.stringify({ push: true, sms: false, email: false }) } });

  const stamp = Date.now();
  const a = await d.alert.create({
    data: {
      sourceUrl: `https://nafdac.gov.ng/kabinet-timing-check-${stamp}/`,
      title: `Timing check ${stamp}: recall of ${pack.name}`,
      publishedAt: new Date(),
      bodyText: `Timing check. Recall of ${pack.name} with NAFDAC number ${pack.nrn}.`,
      extracted: JSON.stringify({ confidence: 0.99 }),
      nrns: JSON.stringify([pack.nrn]),
      products: JSON.stringify([pack.name]),
      alertType: "recall",
    },
  });
  const key = process.env.FUNC_KEY ?? (await getSecret("functions-key"));
  const out: Record<string, unknown> = { pack: pack.name, nrn: pack.nrn, verdictBefore: before.verdict };
  try {
    const t0 = Date.now();
    const r = await fetch(`${FUNC}/api/agent-trigger`, { method: "POST", headers: { "x-functions-key": key, "content-type": "application/json" }, body: JSON.stringify({ agent: "triage", ids: [a.id] }) });
    const t1 = Date.now();
    out.triageResponse = await r.json();
    const after = await d.alert.findUnique({ where: { id: a.id } });
    const match = await d.alertMatch.findFirst({ where: { alertId: a.id } });
    const n = await d.notification.findFirst({ where: { householdId: member.householdId, dedupeKey: { contains: a.id } }, include: { sends: true } });
    const p = await d.pack.findUnique({ where: { id: pack.id } });
    out.decision = after?.triageDecision;
    out.status = after?.status;
    out.verdictAfter = p?.verdict;
    out.ms = {
      triageApproveMatchNotify: t1 - t0,
      alertCreatedToApproved: after?.reviewedAt ? after.reviewedAt.getTime() - a.createdAt.getTime() : null,
      approvedToMatch: match && after?.reviewedAt ? match.createdAt.getTime() - after.reviewedAt.getTime() : null,
      matchToNotification: match && n ? n.createdAt.getTime() - match.createdAt.getTime() : null,
      notificationToPushAccepted: n ? Math.max(0, ...n.sends.filter((s) => s.channel === "push").map((s) => s.createdAt.getTime() - n.createdAt.getTime())) : null,
    };
    out.sends = n?.sends.map((s) => `${s.channel}:${s.status}`);
  } finally {
    await retractAlert(d, a.id, "timing-check", "Timing check finished");
    const restored = await d.pack.findUnique({ where: { id: pack.id } });
    out.verdictRestored = restored?.verdict;
    out.restoredExactly = restored?.verdict === before.verdict && restored?.verdictReasons === before.reasons;
    await d.member.update({ where: { id: member.id }, data: { notifyPrefs: prefs } });
    await d.agentRun.updateMany({ where: { refId: a.id }, data: { refId: null } }).catch(() => undefined);
    await d.alert.delete({ where: { id: a.id } });
  }
  // How long the hourly poll itself takes, from its recent runs.
  const runs = await d.syncRun.findMany({ where: { kind: "alerts", finishedAt: { not: null } }, orderBy: { startedAt: "desc" }, take: 24 });
  const durs = runs.map((r) => r.finishedAt!.getTime() - r.startedAt.getTime());
  out.pollRunMs = durs.length ? { runs: durs.length, p50: pct(durs, 50), p95: pct(durs, 95) } : null;
  return out;
}

const mode = process.argv[2] ?? "all";
const result: Record<string, unknown> = { at: new Date().toISOString() };
if (mode === "snaps" || mode === "all") result.snaps = await snaps(Number(process.env.N ?? 20));
if (mode === "alert" || mode === "all") result.alert = await alert();
console.log(JSON.stringify(result, null, 1));
process.exit(0);
