// Live end-to-end check against the deployed API, using the synthetic fixture photos.
//   BASE=https://<your-host> REVIEWER_EMAIL=<reviewer email> ADMIN_TOKEN=$(az account get-access-token --scope api://<admin app>/admin.access --query accessToken -o tsv) \
//   REVIEWER_CODE=$(az keyvault secret show ...) tsx scripts/e2e.ts
// Prints a JSON summary. Exits non-zero if an expected verdict is not met.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = process.env.BASE ?? "http://localhost:8080";
const REVIEWER = process.env.REVIEWER_EMAIL ?? "play-reviewer@example.com";
const ADMIN = process.env.ADMIN_TOKEN ?? "";
const CODE = process.env.REVIEWER_CODE ?? "";
const here = dirname(fileURLToPath(import.meta.url));
const fx = (f: string) => readFileSync(join(here, "..", "test", "fixtures", "packs", f));
const device = `e2e-${Date.now()}`;
const out: Record<string, unknown> = { base: BASE, startedAt: new Date().toISOString() };
let token = "";

async function call(method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
  const headers: Record<string, string> = { "x-device-id": device, ...extra };
  if (token && !extra.Authorization) headers.Authorization = `Bearer ${token}`;
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const t = Date.now();
  const r = await fetch(`${BASE}${path}`, { method, headers, body: payload });
  const ms = Date.now() - t;
  const json = r.headers.get("content-type")?.includes("json") ? await r.json() : null;
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(json)}`);
  return { json: json as any, ms };
}

async function snap(file: string, personId?: string) {
  const f = new FormData();
  f.append("front", new Blob([new Uint8Array(fx(file))], { type: "image/png" }), file);
  if (personId) f.append("personId", personId);
  const s = await call("POST", "/api/snaps", f);
  const v = (k: string) => s.json.fields[k].value;
  const fields = { name: v("name"), activeIngredients: v("activeIngredients"), strength: v("strength"), form: v("form"), nrn: v("nrn"), batch: v("batch"), manufactureDate: v("manufactureDate"), expiryDate: v("expiryDate") };
  const c = await call("POST", `/api/snaps/${s.json.snapId}/confirm`, { fields, personId: personId ?? null, lang: "en" });
  return { snapId: s.json.snapId, read: fields, confidence: Object.fromEntries(Object.entries(s.json.fields).map(([k, x]: [string, any]) => [k, x.confidence])), readMs: s.ms, confirmMs: c.ms, result: c.json };
}

const summary = (r: Awaited<ReturnType<typeof snap>>) => ({
  snapId: r.snapId,
  nrnRead: r.read.nrn,
  batchRead: r.read.batch,
  expiryRead: r.read.expiryDate,
  verdict: r.result.verdict,
  reasons: r.result.reasons.map((x: any) => `${x.severity}:${x.code}`),
  product: r.result.product?.name ?? null,
  explanationGenerated: r.result.explanation?.generated ?? false,
  hasLeaflet: r.result.explanation?.hasLeaflet ?? false,
  quotes: r.result.explanation?.quotes?.length ?? 0,
  textHasDigits: /\d/.test(r.result.explanation?.text ?? ""),
  timingsMs: { read: r.readMs, confirm: r.confirmMs, server: r.result.timings },
});

async function main() {
  const fails: string[] = [];
  out.health = (await call("GET", "/api/health")).json;

  // Green
  const green = await snap("green-front.png");
  out.green = summary(green);
  if (green.result.verdict !== "green") fails.push(`green case gave ${green.result.verdict}`);

  // Amber: unknown NRN
  const amber = await snap("amber-front.png");
  out.amber = summary(amber);
  if (amber.result.verdict !== "amber") fails.push(`amber case gave ${amber.result.verdict}`);
  if (JSON.stringify(amber.result).toLowerCase().includes("fake")) fails.push("amber text says fake");

  // Red: duplicate paracetamol for a 4-year-old. Reviewer account, no email needed.
  await call("POST", "/api/auth/otp/start", { channel: "email", identity: REVIEWER });
  const v = await call("POST", "/api/auth/otp/verify", { channel: "email", identity: REVIEWER, code: CODE });
  token = v.json.accessToken;
  await call("POST", "/api/consent", { granted: true });
  const person = (await call("POST", "/api/persons", { displayName: `E2E child ${new Date().toISOString().slice(11, 19)}`, health: { ageBand: "1-5", allergies: [] } })).json.person;
  const first = await snap("red-para-syrup.png", person.id);
  await call("POST", "/api/packs", { snapId: first.snapId, personId: person.id, checkinEnabled: false });
  const red = await snap("red-cold-syrup.png", person.id);
  out.red = { person: person.displayName, firstPack: summary(first), second: summary(red) };
  if (red.result.verdict !== "red") fails.push(`red case gave ${red.result.verdict}`);
  if (!red.result.reasons.some((x: any) => x.code === "R1_DUPLICATE_INGREDIENT")) fails.push("no duplicate-ingredient reason");

  // Pidgin voice note
  const pid = red.result.product?.id ?? green.result.product?.id;
  if (pid) {
    const ex = (await call("POST", `/api/explain/${pid}?lang=pcm`)).json;
    let audio = { bytes: 0, seconds: 0, contentType: "" };
    if (ex.audioUrl) {
      const a = await fetch(ex.audioUrl);
      const buf = Buffer.from(await a.arrayBuffer());
      audio = { bytes: buf.length, seconds: Math.round((buf.length * 8) / 48000), contentType: a.headers.get("content-type") ?? "" };
      mkdirSync(join(here, "..", "..", "release"), { recursive: true });
      writeFileSync(join(here, "..", "..", "release", "e2e-pidgin.mp3"), buf);
    }
    out.pidginVoice = { productId: pid, textStart: String(ex.text).slice(0, 160), quotes: ex.quotes.length, audio };
    if (!audio.bytes || audio.seconds < 5) fails.push("pidgin voice note missing or too short");
  }

  // Alerts: approve one real alert (with an NRN) in admin and confirm the match on a test pack.
  if (ADMIN) {
    const adminH = { Authorization: `Bearer ${ADMIN}` };
    const pending = (await call("GET", "/api/admin/alerts?status=pending_review", undefined, adminH)).json.alerts as any[];
    const approvedBefore = (await call("GET", "/api/admin/alerts?status=approved", undefined, adminH)).json.alerts as any[];
    const pick = [...pending, ...approvedBefore].find((a) => a.nrns.length && a.batches.length) ?? [...pending, ...approvedBefore].find((a) => a.nrns.length);
    if (!pick) fails.push("no alert with an NRN to approve");
    else {
      const nrn = pick.nrns[0];
      const batch = pick.batches[0] ?? "E2E1";
      const typed = await call("POST", "/api/snaps/manual", { fields: { name: `Test pack for ${nrn}`, activeIngredients: [], nrn, batch, expiryDate: "12/2027" }, personId: person.id, lang: "en" });
      await call("POST", "/api/packs", { snapId: typed.json.snapId, personId: person.id });
      const preview = (await call("GET", `/api/admin/alerts/${pick.id}/preview`, undefined, adminH)).json;
      const approve = pick.status === "approved" ? { json: { note: "already approved", ...(await call("POST", `/api/admin/alerts/${pick.id}/approve`, undefined, adminH)).json } } : await call("POST", `/api/admin/alerts/${pick.id}/approve`, undefined, adminH);
      const mine = (await call("GET", "/api/alerts/mine")).json.matches as any[];
      const hit = mine.find((m) => m.alert.id === pick.id);
      const recheck = await call("POST", "/api/snaps/manual", { fields: { name: "Recheck", activeIngredients: [], nrn, batch, expiryDate: "12/2027" }, lang: "en" });
      out.alert = { id: pick.id, title: pick.title, nrn, batch, previewMatches: preview.count, approve: approve.json, matchedInApp: !!hit, matchedOn: hit?.matchedOn, recheckVerdict: recheck.json.verdict };
      if (!hit) fails.push("approved alert did not reach the household");
      if (recheck.json.verdict !== "red") fails.push("pack on an approved alert is not red");
    }
  }

  out.finishedAt = new Date().toISOString();
  out.failures = fails;
  console.log(JSON.stringify(out, null, 2));
  if (fails.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  console.log(JSON.stringify(out, null, 2));
  process.exit(1);
});
