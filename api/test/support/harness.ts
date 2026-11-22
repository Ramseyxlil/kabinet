// Shared test setup: the real Fastify app over an in-memory database, a fake model that "reads"
// the fixture pack photos, fixed secrets and captured sign-in codes.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vitest";
import { buildApp } from "../../src/app.js";
import { setSecretOverride } from "../../src/lib/azure.js";
import { MemoryBlobStore, setBlobStore } from "../../src/lib/blob.js";
import { setDb } from "../../src/lib/db.js";
import { LocalSigner, setSigner } from "../../src/lib/jwt.js";
import { setCeilingCheck, setModelClient, setUsageHook, type ModelClient } from "../../src/lib/model.js";
import { setOtpProvider } from "../../src/lib/otp.js";
import { setTts } from "../../src/lib/speech.js";
import { FIXTURES } from "../../scripts/make-fixtures.js";
import { fakeDb } from "../fakeDb.js";

const dir = join(__dirname, "..", "fixtures", "packs");
const images = Object.fromEntries(FIXTURES.map((f) => [f.file, readFileSync(join(dir, f.file))]));

const fakeModel: ModelClient = {
  async json<T>(o: Parameters<ModelClient["json"]>[0]) {
    const img = o.parts.find((p) => p.type === "image");
    const b64 = img && img.type === "image" ? img.dataUrl.split(",")[1]! : "";
    const fx = FIXTURES.find((f) => images[f.file]!.toString("base64") === b64);
    if (!fx) throw new Error("unknown fixture");
    const v = (value: unknown) => ({ value, confidence: 0.95 });
    const data = { name: v(fx.name), activeIngredients: v(fx.ingredients.split(", ")), strength: v(fx.strength), form: v(fx.form), nrn: v(fx.nrn), batch: v(fx.batch), manufactureDate: v(fx.mfg), expiryDate: v(fx.exp), manufacturer: v(null) };
    return { data: data as T, usage: { promptTokens: 1200, completionTokens: 150 } };
  },
  async text() {
    return { text: "This medicine treats the condition on the label. Swallow it with water.", usage: { promptTokens: 900, completionTokens: 80 } };
  },
};

function multipart(files: { field: string; name: string; data: Buffer; type: string }[], fields: Record<string, string> = {}) {
  const boundary = "----kabinettest";
  const chunks: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  for (const f of files) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${f.field}"; filename="${f.name}"\r\nContent-Type: ${f.type}\r\n\r\n`));
    chunks.push(f.data, Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

export async function harness() {
  const db = fakeDb();
  const codes: string[] = [];
  setDb(db as never);
  setBlobStore(new MemoryBlobStore());
  setModelClient(fakeModel);
  setUsageHook(async () => undefined);
  setCeilingCheck(async () => false);
  setSigner(new LocalSigner());
  setTts({ synthesize: async (text) => ({ audio: Buffer.alloc(48_000), durationMs: 8000 + text.length }) });
  setOtpProvider({ channel: "email", send: async (_to, code) => void codes.push(code) });
  const secrets: Record<string, string> = {
    "field-encryption-key": Buffer.alloc(32, 7).toString("base64"),
    "otp-pepper": "pepper",
    "refresh-pepper": "pepper2",
    "config-snaps-per-day": "50",
    "config-daily-token-ceiling": "1000000",
    "reviewer-email": "play-reviewer@example.com",
    "reviewer-phone": "+2348000000000",
    "reviewer-otp-code": "246810",
    "admin-emails": "",
    "admin-oids": "",
  };
  for (const [k, v] of Object.entries(secrets)) setSecretOverride(k, v);
  const product = (greenbookId: number, nrn: string, name: string, ingredients: string[]) =>
    db.product.create({ data: { greenbookId, nrn, nrnRaw: nrn, name, nameNorm: name.toLowerCase(), ingredients: JSON.stringify(ingredients), status: "Active", expiryDate: new Date("2029-12-31"), detailUrl: "x", raw: "{}", contentHash: "h", strength: null } });
  await product(91, "B4-4561", "Flu-Cof Tablets", ["paracetamol", "pseudoephedrine", "chlorphenamine", "dextromethorphan"]);
  await product(105, "B4-6718", "Ibucap Cold & Flu Syrup", ["paracetamol", "phenylephrine", "chlorphenamine"]);
  await product(500, "04-6810", "Paracetamol Paediatric Syrup", ["paracetamol"]);
  const app = await buildApp();
  let devices = 0;

  /** Signs in by email and returns headers with the bearer token and a device id. */
  async function signedIn(email: string): Promise<Record<string, string>> {
    const device = { "x-device-id": `device-test-${String(++devices).padStart(4, "0")}` };
    await app.inject({ method: "POST", url: "/api/auth/otp/start", payload: { channel: "email", identity: email }, headers: device });
    const r = await app.inject({ method: "POST", url: "/api/auth/otp/verify", payload: { channel: "email", identity: email, code: codes.pop()! }, headers: device });
    expect(r.statusCode, r.body).toBe(200);
    return { authorization: `Bearer ${r.json().accessToken}`, ...device };
  }

  /** Snaps a fixture photo and confirms what was read. Returns the snap id. */
  async function confirmedSnap(file: string, headers: Record<string, string>, personId?: string): Promise<string> {
    const m = multipart([{ field: "front", name: file, data: images[file]!, type: "image/png" }], personId ? { personId } : {});
    const s = await app.inject({ method: "POST", url: "/api/snaps", payload: m.payload, headers: { ...m.headers, ...headers } });
    expect(s.statusCode, s.body).toBe(200);
    const fields = s.json().fields as Record<string, { value: unknown }>;
    const v = (k: string) => fields[k]!.value;
    const c = await app.inject({ method: "POST", url: `/api/snaps/${s.json().snapId}/confirm`, headers, payload: { lang: "en", personId: personId ?? null, fields: { name: v("name"), activeIngredients: v("activeIngredients"), strength: v("strength"), form: v("form"), nrn: v("nrn"), batch: v("batch"), manufactureDate: v("manufactureDate"), expiryDate: v("expiryDate") } } });
    expect(c.statusCode, c.body).toBe(200);
    return s.json().snapId as string;
  }

  return { app, db, codes, signedIn, confirmedSnap };
}
