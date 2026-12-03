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
import { exportJWK, generateKeyPair, SignJWT, createLocalJWKSet } from "jose";
import { setGoogleKeys } from "../src/lib/google.js";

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
// Guests, guest import and Google sign-in (v2.0 Phase 2). Same setup as snap.integration.test.ts.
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
  await product(91, "A4-8550", "Zonagin 500 mg Tablets", ["paracetamol"]);
  const ibucap = await product(105, "B4-6718", "Ibucap Cold & Flu Syrup", ["paracetamol", "phenylephrine", "chlorphenamine"]);
  await product(500, "04-6810", "Paracetamol Paediatric Syrup", ["paracetamol"]);
  await db.leafletText.create({ data: { productId: ibucap.id, sourceUrl: "x", text: LEAFLET, method: "pdf-text", status: "ok", chars: LEAFLET.length } });

  app = await buildApp();
});



const guestDevice = { "x-device-id": "device-guest-0001" };

describe("guest checks (no account)", () => {
  it("a guest's person and cabinet from the phone make the same red duplicate verdict", async () => {
    const s = await snap("red-cold-syrup.png", guestDevice);
    const guest = {
      person: { displayName: "Ada", health: { ageBand: "1-5", allergies: [] } },
      cabinet: [{ name: "Paracetamol Paediatric Syrup", ingredients: ["paracetamol"], nrn: "04-6810", batch: "PS25031" }],
    };
    const r = await app.inject({ method: "POST", url: `/api/snaps/${s.snapId}/confirm`, headers: guestDevice, payload: { ...confirmBody(s.fields), guest } });
    expect(r.statusCode, r.body).toBe(200);
    const body = r.json();
    expect(body.verdict).toBe("red");
    const dup = body.reasons.find((x: { code: string }) => x.code === "R1_DUPLICATE_INGREDIENT");
    expect(dup.text.en).toContain("Ada");
    expect(dup.text.en).toContain("pharmacist or doctor today");

    // Without the cabinet there is nothing to clash with: never red for a duplicate.
    const s2 = await snap("red-cold-syrup.png", guestDevice);
    const r2 = await app.inject({ method: "POST", url: `/api/snaps/${s2.snapId}/confirm`, headers: guestDevice, payload: confirmBody(s2.fields) });
    expect(r2.json().reasons.map((x: { code: string }) => x.code)).not.toContain("R1_DUPLICATE_INGREDIENT");
  });

  it("a guest's stated allergy by drug class fires", async () => {
    const s = await snap("red-cold-syrup.png", guestDevice);
    const guest = { person: { displayName: "Ada", health: { ageBand: "18-64", allergies: ["paracetamol"] } }, cabinet: [] };
    const r = await app.inject({ method: "POST", url: `/api/snaps/${s.snapId}/confirm`, headers: guestDevice, payload: { ...confirmBody(s.fields), guest } });
    expect(r.json().verdict).toBe("red");
    expect(r.json().reasons.map((x: { code: string }) => x.code)).toContain("R4_ALLERGY");
  });

  it("a signed-in household's checks ignore any guest data sent with them", async () => {
    const token = await signIn("ignores-guest@example.com");
    const auth = { authorization: `Bearer ${token}`, ...guestDevice };
    const s = await snap("red-cold-syrup.png", auth);
    const guest = { person: { displayName: "Ada", health: { ageBand: "18-64", allergies: ["paracetamol"] } }, cabinet: [] };
    const r = await app.inject({ method: "POST", url: `/api/snaps/${s.snapId}/confirm`, headers: auth, payload: { ...confirmBody(s.fields), guest } });
    expect(r.json().reasons.map((x: { code: string }) => x.code)).not.toContain("R4_ALLERGY");
  });
});

describe("guest to account", () => {
  it("moves the phone's people, packs and doses into the new account, and a repeat changes nothing", async () => {
    // As a guest: one snap confirmed for Ada, kept on the phone.
    const s = await snap("red-para-syrup.png", guestDevice);
    await app.inject({ method: "POST", url: `/api/snaps/${s.snapId}/confirm`, headers: guestDevice, payload: confirmBody(s.fields) });

    // Signs up; consent for health data; then the import.
    const token = await signIn("guest-moves@example.com");
    const auth = { authorization: `Bearer ${token}`, ...guestDevice };
    await app.inject({ method: "POST", url: "/api/consent", headers: auth, payload: { granted: true } });
    const today = new Date();
    today.setUTCHours(8, 0, 0, 0);
    const payload = {
      persons: [{ localId: "local-ada", displayName: "Ada", health: { ageBand: "1-5", allergies: [] } }],
      packs: [{ localId: "local-pack-1", snapId: s.snapId, personLocalId: "local-ada", times: ["08:00", "20:00"], checkinEnabled: false, expiryReminder: true }],
      doses: [{ packLocalId: "local-pack-1", scheduledFor: today.toISOString(), action: "taken" }],
    };
    const r = await app.inject({ method: "POST", url: "/api/account/import-guest", headers: auth, payload });
    expect(r.statusCode, r.body).toBe(200);
    const out = r.json();
    expect(out.failed).toEqual([]);
    expect(out.doses).toBe(1);

    const cab = (await app.inject({ method: "GET", url: "/api/cabinet", headers: auth })).json();
    expect(cab.persons.map((p: { displayName: string }) => p.displayName)).toEqual(["Ada"]);
    expect(cab.packs).toHaveLength(1);
    expect(cab.packs[0].personId).toBe(out.personIds["local-ada"]);
    expect(cab.packs[0].schedules[0].times).toEqual(["08:00", "20:00"]);

    // Safe to repeat (for example after a dropped connection): same ids, nothing doubled.
    const again = (await app.inject({ method: "POST", url: "/api/account/import-guest", headers: auth, payload })).json();
    expect(again.personIds).toEqual(out.personIds);
    expect(again.packIds).toEqual(out.packIds);
    const cab2 = (await app.inject({ method: "GET", url: "/api/cabinet", headers: auth })).json();
    expect(cab2.persons).toHaveLength(1);
    expect(cab2.packs).toHaveLength(1);
  });

  it("people with health details need consent first; another phone's snap is never taken", async () => {
    const token = await signIn("no-consent@example.com");
    const auth = { authorization: `Bearer ${token}`, "x-device-id": "device-other-0002" };
    const r = await app.inject({ method: "POST", url: "/api/account/import-guest", headers: auth, payload: { persons: [{ localId: "p", displayName: "Bola", health: { ageBand: "18-64" } }] } });
    expect(r.statusCode).toBe(403);
    const s = await snap("green-front.png", guestDevice);
    await app.inject({ method: "POST", url: "/api/consent", headers: auth, payload: { granted: true } });
    const stolen = await app.inject({ method: "POST", url: "/api/account/import-guest", headers: auth, payload: { packs: [{ localId: "x", snapId: s.snapId }] } });
    expect(stolen.statusCode).toBe(409);
  });
});

describe("Continue with Google", () => {
  it("a valid Google ID token signs in to the same account as that email's codes", async () => {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
    setGoogleKeys(createLocalJWKSet({ keys: [jwk] }));
    process.env.GOOGLE_OAUTH_CLIENT_IDS = "web-client.apps.googleusercontent.com";
    const token = (claims: Record<string, unknown>, aud = "web-client.apps.googleusercontent.com") =>
      new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer("https://accounts.google.com").setAudience(aud).setIssuedAt().setExpirationTime("5m").sign(privateKey);

    const viaEmail = await signIn("Same.Person@example.com");
    const me1 = (await app.inject({ method: "GET", url: "/api/me", headers: { authorization: `Bearer ${viaEmail}` } })).json();

    const ok = await app.inject({ method: "POST", url: "/api/auth/google", payload: { idToken: await token({ sub: "g-1", email: "same.person@example.com", email_verified: true }) } });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().member.id).toBe(me1.member?.id ?? me1.id);
    // The app says "You're signed in as <email>" and shows it in Me.
    expect(ok.json().email).toBe("same.person@example.com");

    const wrongAud = await app.inject({ method: "POST", url: "/api/auth/google", payload: { idToken: await token({ sub: "g-1", email: "a@example.com", email_verified: true }, "someone-else") } });
    expect(wrongAud.statusCode).toBe(401);
    expect(wrongAud.json().code).toBe("google_token_invalid");
    const unverified = await app.inject({ method: "POST", url: "/api/auth/google", payload: { idToken: await token({ sub: "g-2", email: "b@example.com", email_verified: false }) } });
    expect(unverified.json().code).toBe("google_email_unverified");
    setGoogleKeys(null);
  });
});

describe("WHO alerts are amber only", () => {
  it("a WHO alert naming the product gives amber, even if it lists a NAFDAC number; only NAFDAC gives red", async () => {
    const who = await db.alert.create({ data: { sourceUrl: "https://www.who.int/news/item/test-who-alert", title: "Medical Product Alert N1/2026: falsified Zonagin", publishedAt: new Date(), bodyText: "x", nrns: JSON.stringify(["A4-8550"]), batches: "[]", products: JSON.stringify([{ name: "Zonagin 500 mg Tablets", batches: [], manufacturer: null }]), source: "who", status: "approved" } });
    const s = await snap("green-front.png", guestDevice);
    const r = (await app.inject({ method: "POST", url: `/api/snaps/${s.snapId}/confirm`, headers: guestDevice, payload: confirmBody(s.fields) })).json();
    expect(r.verdict).toBe("amber");
    const codes = r.reasons.map((x: { code: string }) => x.code);
    expect(codes).toContain("WHO_ALERT");
    expect(codes).not.toContain("R3_NAFDAC_ALERT");
    expect(JSON.stringify(r)).not.toMatch(/fake/i);

    const nafdac = await db.alert.create({ data: { sourceUrl: "https://nafdac.gov.ng/test-flu-cof", title: "NAFDAC alert: falsified Zonagin", publishedAt: new Date(), bodyText: "x", nrns: JSON.stringify(["A4-8550"]), batches: "[]", source: "nafdac", status: "approved" } });
    const s2 = await snap("green-front.png", guestDevice);
    const r2 = (await app.inject({ method: "POST", url: `/api/snaps/${s2.snapId}/confirm`, headers: guestDevice, payload: confirmBody(s2.fields) })).json();
    expect(r2.verdict).toBe("red");
    await db.alert.update({ where: { id: who.id }, data: { status: "retracted" } });
    await db.alert.update({ where: { id: nafdac.id }, data: { status: "retracted" } });
  });
});
