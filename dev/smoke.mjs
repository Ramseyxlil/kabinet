// End-to-end check of the local dev stack: `node dev/smoke.mjs` after `docker compose up`.
// Signs in, snaps the fixture packs, checks each verdict, runs the scrapers against the fake sources
// and checks the recall reaches the matching pack. Exits non-zero on the first failure.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const API = process.env.API ?? "http://localhost:8080";
const ADMIN = process.env.ADMIN ?? "http://localhost:5173";
const FUNC = process.env.FUNC ?? "http://localhost:7071";
const FKEY = process.env.LOCAL_FUNCTIONS_KEY ?? "local-functions-key";
const packs = join(here, "..", "api", "test", "fixtures", "packs");
const device = { "x-device-id": `device-smoke-${Date.now()}` };
let failures = 0;

function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failures++;
  return ok;
}

async function call(method, path, body, headers = {}, base = API) {
  const isForm = body instanceof FormData;
  const r = await fetch(base + path, { method, headers: { ...device, ...headers, ...(body && !isForm ? { "content-type": "application/json" } : {}) }, body: body ? (isForm ? body : JSON.stringify(body)) : undefined });
  const text = await r.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, json };
}

async function snap(file, auth) {
  const fd = new FormData();
  fd.append("front", new Blob([readFileSync(join(packs, file))], { type: "image/png" }), file);
  const s = await call("POST", "/api/snaps", fd, auth);
  if (s.status !== 200) return { error: s };
  const f = s.json.fields;
  const v = (k) => f[k]?.value ?? null;
  const c = await call("POST", `/api/snaps/${s.json.snapId}/confirm`, { lang: "en", personId: null, fields: { name: v("name"), activeIngredients: v("activeIngredients") ?? [], strength: v("strength"), form: v("form"), nrn: v("nrn"), batch: v("batch"), manufactureDate: v("manufactureDate"), expiryDate: v("expiryDate") } }, auth);
  return { snapId: s.json.snapId, fields: f, confirm: c };
}

async function runTimer(name) {
  const r = await fetch(`${FUNC}/admin/functions/${name}`, { method: "POST", headers: { "x-functions-key": FKEY, "content-type": "application/json" }, body: JSON.stringify({ input: "" }) });
  return r.status;
}

const health = await call("GET", "/api/health");
check("API health", health.status === 200);
const config = await call("GET", "/api/config");
check("config has BRAND_CREDIT", typeof config.json.brandCredit === "string" && config.json.brandCredit.length > 0, config.json.brandCredit);
const site = await fetch(API + "/");
const html = await site.text();
check("website served", site.ok && html.includes(config.json.brandCredit));

// The fixed reviewer login of the local stack (see api/src/dev/local.ts).
await call("POST", "/api/auth/otp/start", { channel: "email", identity: "play-reviewer@example.com" });
const v = await call("POST", "/api/auth/otp/verify", { channel: "email", identity: "play-reviewer@example.com", code: "246810" });
check("sign in", v.status === 200, `HTTP ${v.status}`);
const auth = { authorization: `Bearer ${v.json.accessToken}` };

const green = await snap("green-front.png", auth);
check("registered, in-date pack is green", green.confirm?.json?.verdict === "green", JSON.stringify(green.confirm?.json?.verdict ?? green.error));
const amber = await snap("amber-front.png", auth);
check("pack not in the Greenbook is amber", amber.confirm?.json?.verdict === "amber", JSON.stringify(amber.confirm?.json?.verdict ?? amber.error));

// A photo the fake model cannot read: every field comes back empty and low confidence.
const unknownFd = new FormData();
unknownFd.append("front", new Blob([readFileSync(join(here, "..", "store-listing", "icon-512.png"))], { type: "image/png" }), "other.png");
const unknown = await call("POST", "/api/snaps", unknownFd, auth);
const lowConf = unknown.status === 200 && Object.values(unknown.json.fields ?? {}).every((f) => !f || (f.confidence ?? 0) < 0.5);
check("unreadable photo: every field low confidence (user must confirm)", lowConf, `HTTP ${unknown.status}`);
if (unknown.status === 200) {
  const c = await call("POST", `/api/snaps/${unknown.json.snapId}/confirm`, { lang: "en", personId: null, fields: { name: "Unknown syrup", activeIngredients: [], strength: null, form: null, nrn: null, batch: null, manufactureDate: null, expiryDate: null } }, auth);
  check("unreadable pack with nothing confirmed is never green", c.status !== 200 || c.json.verdict !== "green", JSON.stringify(c.json.verdict ?? c.status));
}

// Mission control through the Vite proxy, as the local owner.
const me = await call("GET", "/api/admin/me", null, { authorization: "Bearer local-owner" }, ADMIN);
check("Mission control signs in as the local owner", me.status === 200 && me.json?.admin?.email === "owner@localhost", `HTTP ${me.status}`);
const notOwner = await call("GET", "/api/admin/me", null, { authorization: "Bearer someone-else" });
check("any other admin token is refused", notOwner.status === 401 || notOwner.status === 403, `HTTP ${notOwner.status}`);

// Functions: the read-only Play check answers from the fake Play client.
const pc = await fetch(`${FUNC}/api/agent-trigger`, { method: "POST", headers: { "x-functions-key": FKEY, "content-type": "application/json" }, body: JSON.stringify({ agent: "play-check" }) });
const pcj = await pc.json().catch(() => ({}));
check("Functions play-check lists family_care with monthly, yearly and trial", pc.ok && pcj.products?.includes("family_care") && pcj.plans?.[0]?.offers?.length === 2, `HTTP ${pc.status}`);

// Scrapers against the fake sources, then alert matching.
check("greenbook-sync runs", (await runTimer("greenbook-sync")) === 202);
check("alerts-poll runs", (await runTimer("alerts-poll")) === 202);
let matched = false;
for (let i = 0; i < 40 && !matched; i++) {
  await new Promise((r) => setTimeout(r, 3000));
  const alerts = await call("GET", "/api/admin/alerts", null, { authorization: "Bearer local-owner" });
  const list = Array.isArray(alerts.json) ? alerts.json : alerts.json?.alerts ?? alerts.json?.items ?? [];
  matched = list.some((a) => String(a.title ?? "").includes("999/2026"));
}
check("the local test recall was fetched and stored", matched);

console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
