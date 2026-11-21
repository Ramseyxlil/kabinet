import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { setSecretOverride } from "../src/lib/azure.js";
import { MemoryBlobStore, setBlobStore } from "../src/lib/blob.js";
import { setDb } from "../src/lib/db.js";
import { LocalSigner, setSigner } from "../src/lib/jwt.js";
import { setCeilingCheck, setModelClient, setUsageHook, type ModelClient } from "../src/lib/model.js";
import { setOtpProvider } from "../src/lib/otp.js";
import { setTts } from "../src/lib/speech.js";
import { runAlertMatch } from "../src/lib/match.js";
import { FIXTURES } from "../scripts/make-fixtures.js";
import { fakeDb } from "./fakeDb.js";

const dir = join(__dirname, "fixtures", "packs");
const images = Object.fromEntries(FIXTURES.map((f) => [f.file, readFileSync(join(dir, f.file))]));

// The fake model "reads" a fixture by recognising its bytes, and returns what is printed on it.
const fakeModel: ModelClient = {
  async json<T>(o: Parameters<ModelClient["json"]>[0]) {
    const img = o.parts.find((p) => p.type === "image");
    const b64 = img && img.type === "image" ? img.dataUrl.split(",")[1]! : "";
    const fx = FIXTURES.find((f) => images[f.file]!.toString("base64") === b64);
    if (!fx) throw new Error("unknown fixture");
    const v = (value: unknown) => ({ value, confidence: 0.95 });
    const data = {
      name: v(fx.name),
      activeIngredients: v(fx.ingredients.split(", ")),
      strength: v(fx.strength),
      form: v(fx.form),
      nrn: v(fx.nrn),
      batch: v(fx.batch),
      manufactureDate: v(fx.mfg),
      expiryDate: v(fx.exp),
      manufacturer: v(null),
    };
    return { data: data as T, usage: { promptTokens: 1200, completionTokens: 150 } };
  },
  async text() {
    // Includes a sentence with a number on purpose: it must be stripped.
    return { text: "This syrup eases cold and flu symptoms. Give 5 ml three times a day. Shake the bottle well before use. Stop and see a doctor if a rash appears.", usage: { promptTokens: 900, completionTokens: 80 } };
  },
};

const LEAFLET =
  "Ibucap Cold & Flu Syrup. Therapeutic indications: relief of cold and flu symptoms. Posology and method of administration: Children 2 to 5 years: 5 ml three times daily. Children 6 to 12 years: 10 ml three times daily. Do not exceed the stated dose. Side effects: drowsiness, rash. Storage: store below 30C. ".repeat(2);

let app: FastifyInstance;
let db: ReturnType<typeof fakeDb>;
const codes: string[] = [];
const device = { "x-device-id": "device-test-0001" };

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

async function snap(file: string, headers: Record<string, string>, personId?: string) {
  const m = multipart([{ field: "front", name: file, data: images[file]!, type: "image/png" }], personId ? { personId } : {});
  const r = await app.inject({ method: "POST", url: "/api/snaps", payload: m.payload, headers: { ...m.headers, ...headers } });
  expect(r.statusCode, r.body).toBe(200);
  return r.json() as { snapId: string; fields: Record<string, { value: unknown }> };
}

function confirmBody(fields: Record<string, { value: unknown }>, personId?: string, lang = "en") {
  const v = (k: string) => fields[k]!.value;
  return { lang, personId: personId ?? null, fields: { name: v("name"), activeIngredients: v("activeIngredients"), strength: v("strength"), form: v("form"), nrn: v("nrn"), batch: v("batch"), manufactureDate: v("manufactureDate"), expiryDate: v("expiryDate") } };
}

async function signIn(email: string): Promise<string> {
  await app.inject({ method: "POST", url: "/api/auth/otp/start", payload: { channel: "email", identity: email } });
  const code = codes.pop()!;
  const r = await app.inject({ method: "POST", url: "/api/auth/otp/verify", payload: { channel: "email", identity: email, code } });
  expect(r.statusCode, r.body).toBe(200);
  return r.json().accessToken as string;
}

beforeAll(async () => {
  db = fakeDb();
  setDb(db);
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
    "config-snaps-per-day": "20",
    "config-daily-token-ceiling": "1000000",
    "reviewer-email": "play-reviewer@example.com",
    "reviewer-phone": "+2348000000000",
    "reviewer-otp-code": "246810",
    "admin-emails": "",
    "admin-oids": "",
  };
  for (const [k, v] of Object.entries(secrets)) setSecretOverride(k, v);

  const product = (greenbookId: number, nrn: string, name: string, ingredients: string[], extra: Record<string, unknown> = {}) =>
    db.product.create({ data: { greenbookId, nrn, nrnRaw: nrn, name, nameNorm: name.toLowerCase(), ingredients: JSON.stringify(ingredients), status: "Active", expiryDate: new Date("2029-12-31"), detailUrl: "x", raw: "{}", contentHash: "h", strength: null, ...extra } });
  await product(91, "B4-4561", "Flu-Cof Tablets", ["paracetamol", "pseudoephedrine", "chlorphenamine", "dextromethorphan"]);
  const ibucap = await product(105, "B4-6718", "Ibucap Cold & Flu Syrup", ["paracetamol", "phenylephrine", "chlorphenamine"]);
  await product(500, "04-6810", "Paracetamol Paediatric Syrup", ["paracetamol"]);
  await db.leafletText.create({ data: { productId: ibucap.id, sourceUrl: "x", text: LEAFLET, method: "pdf-text", status: "ok", chars: LEAFLET.length } });

  app = await buildApp();
});

describe("snap pipeline", () => {
  it("green: registered, in date, no clash", async () => {
    const s = await snap("green-front.png", device);
    expect(s.fields.nrn!.value).toBe("B4-4561");
    const r = await app.inject({ method: "POST", url: `/api/snaps/${s.snapId}/confirm`, headers: device, payload: confirmBody(s.fields) });
    expect(r.statusCode, r.body).toBe(200);
    const body = r.json();
    expect(body.verdict).toBe("green");
    expect(body.reasons.map((x: { code: string }) => x.code)).toEqual(expect.arrayContaining(["REGISTERED", "IN_DATE", "NO_ALERT"]));
    expect(body.disclaimer.en).toContain("doesn't replace your pharmacist or doctor");
    // No leaflet stored for this product: fixed text, no model call.
    expect(body.explanation.hasLeaflet).toBe(false);
    expect(body.explanation.text).toContain("We don't have the leaflet");
  });

  it("amber: unknown NRN never says fake", async () => {
    const s = await snap("amber-front.png", device);
    const r = await app.inject({ method: "POST", url: `/api/snaps/${s.snapId}/confirm`, headers: device, payload: confirmBody(s.fields) });
    const body = r.json();
    expect(body.verdict).toBe("amber");
    expect(body.reasons[0].code).toBe("NOT_IN_GREENBOOK");
    expect(JSON.stringify(body).toLowerCase()).not.toContain("fake");
  });

  it("explanation is reworded without numbers, with verbatim dose quotes and audio", async () => {
    const s = await snap("red-cold-syrup.png", device);
    const r = await app.inject({ method: "POST", url: `/api/snaps/${s.snapId}/confirm`, headers: device, payload: confirmBody(s.fields, undefined, "pcm") });
    const ex = r.json().explanation;
    expect(ex.hasLeaflet).toBe(true);
    expect(ex.text).not.toMatch(/\d/);
    expect(ex.text).toContain("Shake the bottle");
    expect(ex.quotes.length).toBeGreaterThan(0);
    for (const q of ex.quotes) expect(LEAFLET).toContain(q);
    expect(ex.audioUrl).toMatch(/^memory:\/\/voice\//);
    expect(r.json().schedule.times).toEqual(["07:00", "15:00", "22:00"]);
  });

  it("red: duplicate paracetamol for a 4-year-old", async () => {
    const token = await signIn("parent@example.com");
    const auth = { authorization: `Bearer ${token}`, ...device };
    // Health data needs consent first.
    const noConsent = await app.inject({ method: "POST", url: "/api/persons", headers: auth, payload: { displayName: "Tobi", health: { ageBand: "1-5" } } });
    expect(noConsent.statusCode).toBe(403);
    await app.inject({ method: "POST", url: "/api/consent", headers: auth, payload: { granted: true } });
    const p = await app.inject({ method: "POST", url: "/api/persons", headers: auth, payload: { displayName: "Tobi", health: { ageBand: "1-5", allergies: [] } } });
    const personId = p.json().person.id as string;

    const first = await snap("red-para-syrup.png", auth, personId);
    const c1 = await app.inject({ method: "POST", url: `/api/snaps/${first.snapId}/confirm`, headers: auth, payload: confirmBody(first.fields, personId) });
    expect(c1.statusCode).toBe(200);
    const saved = await app.inject({ method: "POST", url: "/api/packs", headers: auth, payload: { snapId: first.snapId, personId, checkinEnabled: false } });
    expect(saved.statusCode, saved.body).toBe(200);

    const second = await snap("red-cold-syrup.png", auth, personId);
    const c2 = await app.inject({ method: "POST", url: `/api/snaps/${second.snapId}/confirm`, headers: auth, payload: confirmBody(second.fields, personId) });
    const body = c2.json();
    expect(body.verdict).toBe("red");
    const dup = body.reasons.find((x: { code: string }) => x.code === "R1_DUPLICATE_INGREDIENT");
    expect(dup.text.en).toContain("Tobi");
    expect(dup.text.en).toContain("paracetamol");
    expect(dup.text.en).toContain("pharmacist or doctor today");
    expect(body.headline.en).toContain("Talk to a pharmacist or doctor today");

    // Share card has no personal details and renders as PNG.
    const cab = await app.inject({ method: "GET", url: "/api/cabinet", headers: auth });
    const packId = cab.json().packs[0].id;
    const card = await app.inject({ method: "GET", url: `/api/share-card/${packId}`, headers: auth });
    expect(card.headers["content-type"]).toBe("image/png");
    expect(card.rawPayload.subarray(1, 4).toString()).toBe("PNG");

    // An approved alert for this NRN and batch reaches the household.
    await db.alert.create({ data: { sourceUrl: "https://nafdac.gov.ng/test-alert", title: "Test alert", publishedAt: new Date(), bodyText: "x", nrns: JSON.stringify(["04-6810"]), batches: JSON.stringify(["PS25031"]), status: "approved" } });
    const m = await runAlertMatch(db as never);
    expect(m.newMatches).toBe(1);
    const mine = await app.inject({ method: "GET", url: "/api/alerts/mine", headers: auth });
    expect(mine.statusCode, mine.body).toBe(200);
    expect(mine.json().matches[0].pack.name).toBe("Paracetamol Paediatric Syrup");

    // Delete account: everything is soft-deleted at once and sign-in stops working.
    const del = await app.inject({ method: "POST", url: "/api/account/delete", headers: auth });
    expect(del.statusCode).toBe(200);
    const me = await app.inject({ method: "GET", url: "/api/me", headers: auth });
    expect(me.statusCode).toBe(401);
  });

  it("typed NRN still works when checks are paused", async () => {
    setCeilingCheck(async () => true);
    const m = multipart([{ field: "front", name: "a.png", data: images["green-front.png"]!, type: "image/png" }]);
    const paused = await app.inject({ method: "POST", url: "/api/snaps", payload: m.payload, headers: { ...m.headers, ...device } });
    expect(paused.statusCode).toBe(503);
    expect(paused.json().code).toBe("checks_paused");
    const typed = await app.inject({ method: "POST", url: "/api/snaps/manual", headers: device, payload: { lang: "en", fields: { name: "Flu-Cof", nrn: "B4 4561", expiryDate: "12/2027" } } });
    expect(typed.statusCode, typed.body).toBe(200);
    expect(typed.json().verdict).toBe("green");
    setCeilingCheck(async () => false);
  });

  it("reviewer account signs in with the fixed code and nothing is sent", async () => {
    const before = codes.length;
    await app.inject({ method: "POST", url: "/api/auth/otp/start", payload: { channel: "email", identity: "Play-Reviewer@example.com" } });
    expect(codes.length).toBe(before);
    const r = await app.inject({ method: "POST", url: "/api/auth/otp/verify", payload: { channel: "email", identity: "play-reviewer@example.com", code: "246810" } });
    expect(r.statusCode, r.body).toBe(200);
    const logs = await db.auditLog.findMany({ where: { action: "reviewer_login" } });
    expect(logs.length).toBe(1);
  });

  it("OTP locks after 5 wrong tries", async () => {
    await app.inject({ method: "POST", url: "/api/auth/otp/start", payload: { channel: "email", identity: "lock@example.com" } });
    codes.pop();
    let last = 0;
    for (let i = 0; i < 6; i++) last = (await app.inject({ method: "POST", url: "/api/auth/otp/verify", payload: { channel: "email", identity: "lock@example.com", code: "000000" } })).statusCode;
    expect(last).toBe(429);
  });

  it("caps snaps per device per day", async () => {
    setSecretOverride("config-snaps-per-day", "1");
    const m = multipart([{ field: "front", name: "a.png", data: images["green-front.png"]!, type: "image/png" }]);
    const r = await app.inject({ method: "POST", url: "/api/snaps", payload: m.payload, headers: { ...m.headers, "x-device-id": "device-cap-0001" } });
    expect(r.statusCode).toBe(200);
    const r2 = await app.inject({ method: "POST", url: "/api/snaps", payload: m.payload, headers: { ...m.headers, "x-device-id": "device-cap-0001" } });
    expect(r2.statusCode).toBe(429);
    setSecretOverride("config-snaps-per-day", "20");
  });
});
