// Local dev mode: replaces every Azure, Google and model client with a local or fake one, so a
// contributor can run the whole stack with `docker compose up` and no cloud account.
// Loaded only by the dev entry points (api/src/dev/server.ts, functions/src/local.ts), only when
// KABINET_LOCAL=1, and never when NODE_ENV=production.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sql from "mssql";
import { setSecretOverride } from "../lib/azure.js";
import { setBlobStore, type BlobStore, type Container } from "../lib/blob.js";
import { setDb, sqlConfig, db } from "../lib/db.js";
import { LocalSigner, setSigner } from "../lib/jwt.js";
import { MemoryMailer, setMailer, type Mail } from "../lib/mailer.js";
import { setCeilingCheck, setModelClient, type ModelClient, type UserPart } from "../lib/model.js";
import { setPushSender, setSmsSender } from "../lib/notify.js";
import { setOtpProvider } from "../lib/otp.js";
import { setPlayClient, type PlayClient, type SubscriptionV2 } from "../lib/play.js";
import { setStt, setTts } from "../lib/speech.js";
import { setAdminVerifier } from "../auth.js";
import { setIdTokenCheck } from "../routes/controls.js";
import { env } from "../lib/config.js";

const here = dirname(fileURLToPath(import.meta.url));
const log = (msg: string, data: Record<string, unknown> = {}) => console.log(JSON.stringify({ local: true, msg, ...data }));

/** The token Mission control sends in local dev mode. The API accepts it only here. */
export const LOCAL_ADMIN_TOKEN = "local-owner";
export const LOCAL_ADMIN_EMAIL = "owner@localhost";

export function assertLocal(): void {
  if (process.env.KABINET_LOCAL !== "1") throw new Error("local dev fakes need KABINET_LOCAL=1");
  if (env.nodeEnv === "production") throw new Error("local dev fakes refuse to load with NODE_ENV=production");
}

// --- Blob storage on disk (shared by the API and Functions containers through a volume) ---
export class FileBlobStore implements BlobStore {
  constructor(private root: string, private publicBase: string) {
    mkdirSync(root, { recursive: true });
  }
  private file(c: Container, p: string): string {
    if (p.includes("..")) throw new Error("bad blob path");
    return join(this.root, c, p);
  }
  async put(c: Container, p: string, data: Buffer) {
    const f = this.file(c, p);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, data);
  }
  async get(c: Container, p: string) {
    const f = this.file(c, p);
    return existsSync(f) ? readFileSync(f) : null;
  }
  async exists(c: Container, p: string) {
    return existsSync(this.file(c, p));
  }
  async remove(c: Container, p: string) {
    rmSync(this.file(c, p), { force: true });
  }
  async readUrl(c: Container, p: string) {
    return `${this.publicBase}/dev-blob/${c}/${p.split("/").map(encodeURIComponent).join("/")}`;
  }
}

// --- Fake model: reads the fixture pack photos exactly, and nothing else ---
type Fixture = { file: string; name: string; ingredients: string; strength: string; form: string; nrn: string; batch: string; mfg: string; exp: string };

function fixtureDir(): string {
  for (const c of [process.env.FIXTURE_PACKS_DIR ?? "", join(here, "..", "..", "test", "fixtures", "packs"), join(process.cwd(), "api", "test", "fixtures", "packs"), join(process.cwd(), "test", "fixtures", "packs")]) {
    if (c && existsSync(join(c, "fixtures.json"))) return c;
  }
  throw new Error("fixture packs not found");
}

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

/** A value of the right shape for any JSON schema: null where allowed, else empty. */
function emptyFor(schema: Record<string, unknown>): unknown {
  const t = schema.type;
  const types = Array.isArray(t) ? t : [t];
  if (types.includes("null")) return null;
  if (Array.isArray(schema.enum)) return schema.enum[schema.enum.length - 1];
  if (types.includes("object")) {
    const props = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
    return Object.fromEntries(Object.entries(props).map(([k, v]) => [k, k === "confidence" ? 0 : emptyFor(v)]));
  }
  if (types.includes("array")) return [];
  if (types.includes("string")) return "";
  if (types.includes("number") || types.includes("integer")) return 0;
  if (types.includes("boolean")) return false;
  return null;
}

/** Alert extraction without a model: NRNs and batches copied only where the text states them. */
function extractAlertText(text: string) {
  const nrns = [...new Set(text.match(/\b[A-Z0-9]{2}-\d{4,7}\b/g) ?? [])];
  const batches = [...new Set([...text.matchAll(/batch(?:\s*(?:no\.?|number))?\s*[:.]?\s*([A-Z0-9][A-Z0-9-]{3,})/gi)].map((m) => m[1]!.toUpperCase()))];
  const title = text.split("\n")[0]!.replace(/^Title:\s*/, "");
  const lower = text.toLowerCase();
  const alertType = /counterfeit|falsified|fake/.test(lower) ? "counterfeit" : /recall/.test(lower) ? "recall" : /unregistered/.test(lower) ? "unregistered" : /substandard/.test(lower) ? "substandard" : "other";
  const food = /\b(food|noodles|drink|beverage|cosmetic|cream|soap|toothpaste|formula)\b/.test(lower);
  return {
    products: (nrns.length ? nrns : [null]).map((nrn) => ({ name: title.slice(0, 120), nrn, batches, manufacturer: null })),
    alertType,
    isMedicine: !food,
    concernsNigeria: true,
    reason: "Read by the local fake model from the alert text.",
    confidence: nrns.length ? 0.9 : 0.3,
  };
}

export function fakeModel(): ModelClient {
  const dir = fixtureDir();
  const fixtures = JSON.parse(readFileSync(join(dir, "fixtures.json"), "utf8")) as Fixture[];
  const byHash = new Map(fixtures.filter((f) => existsSync(join(dir, f.file))).map((f) => [sha(readFileSync(join(dir, f.file))), f]));
  const usage = { promptTokens: 0, completionTokens: 0 };
  return {
    async json<T>(o: { system: string; parts: UserPart[]; schemaName: string; schema: object }) {
      if (o.schemaName === "pack_fields") {
        const img = o.parts.find((p) => p.type === "image");
        const fx = img && img.type === "image" ? byHash.get(sha(Buffer.from(img.dataUrl.split(",")[1] ?? "", "base64"))) : undefined;
        if (fx) {
          const v = (value: unknown) => ({ value, confidence: 0.99 });
          const data = { name: v(fx.name), activeIngredients: v(fx.ingredients.split(", ")), strength: v(fx.strength), form: v(fx.form), nrn: v(fx.nrn), batch: v(fx.batch), manufactureDate: v(fx.mfg), expiryDate: v(fx.exp), manufacturer: v(null) };
          return { data: data as T, usage };
        }
        // Any other photo: nothing read, every field low confidence, so the user must type it in.
        return { data: emptyFor(o.schema as Record<string, unknown>) as T, usage };
      }
      if (o.schemaName === "nafdac_alert") {
        const text = o.parts.map((p) => (p.type === "text" ? p.text : "")).join("\n");
        return { data: extractAlertText(text) as T, usage };
      }
      return { data: emptyFor(o.schema as Record<string, unknown>) as T, usage };
    },
    async text() {
      return { text: "This is a placeholder explanation from the local fake model. Read the leaflet and ask your pharmacist.", usage };
    },
  };
}

// --- Fake Play: tokens starting with "test-" are active family_care subscriptions ---
const localPrices = new Map([
  ["monthly:NG", { basePlanId: "monthly", regionCode: "NG", currencyCode: "NGN", amount: 1500 }],
  ["yearly:NG", { basePlanId: "yearly", regionCode: "NG", currencyCode: "NGN", amount: 15000 }],
]);
export function fakePlay(): PlayClient {
  return {
    async getSubscription(token: string): Promise<SubscriptionV2> {
      const active = token.startsWith("test-");
      const yearly = token.includes("yearly");
      return {
        subscriptionState: active ? "SUBSCRIPTION_STATE_ACTIVE" : "SUBSCRIPTION_STATE_EXPIRED",
        latestOrderId: `GPA.local-${sha(token).slice(0, 12)}`,
        regionCode: "NG",
        startTime: new Date().toISOString(),
        testPurchase: {},
        acknowledgementState: "ACKNOWLEDGEMENT_STATE_PENDING",
        lineItems: [{ productId: "family_care", expiryTime: new Date(Date.now() + (yearly ? 365 : 30) * 86_400_000).toISOString(), autoRenewingPlan: { autoRenewEnabled: active }, offerDetails: { basePlanId: yearly ? "yearly" : "monthly" } }],
      };
    },
    async acknowledge() {},
    async revokeAndRefund(token: string) {
      log("fake Play refund", { token: token.slice(0, 8) });
    },
    async getPrices() {
      return [...localPrices.values()];
    },
    async setPrice(_p: string, basePlanId: string, regionCode: string, amount: number, currencyCode: string) {
      const key = `${basePlanId}:${regionCode}`;
      const before = localPrices.get(key) ?? null;
      const after = { basePlanId, regionCode, currencyCode, amount };
      localPrices.set(key, after);
      return { before, after };
    },
    async listSubscriptions() {
      const phases = ["P1M free"];
      return {
        status: 200,
        products: ["family_care"],
        plans: [{ productId: "family_care", basePlans: [{ id: "monthly", state: "ACTIVE", autoRenewing: true }, { id: "yearly", state: "ACTIVE", autoRenewing: true }], offers: [{ basePlanId: "monthly", offerId: "trial", state: "ACTIVE", phases }, { basePlanId: "yearly", offerId: "trial", state: "ACTIVE", phases }] }],
      };
    },
  };
}

/** Fixed local secrets. None of these is used anywhere but the local stack. */
const LOCAL_SECRETS: Record<string, string> = {
  "field-encryption-key": Buffer.alloc(32, 11).toString("base64"),
  "otp-pepper": "local-otp-pepper",
  "refresh-pepper": "local-refresh-pepper",
  "approval-signing-key": Buffer.alloc(32, 13).toString("base64"),
  "config-snaps-per-day": "500",
  "config-daily-token-ceiling": "100000000",
  "reviewer-email": "play-reviewer@example.com",
  "reviewer-phone": "+2348000000000",
  "reviewer-otp-code": "246810",
  "admin-emails": LOCAL_ADMIN_EMAIL,
  "admin-oids": "",
  "functions-key": process.env.LOCAL_FUNCTIONS_KEY ?? "local-functions-key",
  "notification-hub-connection": "",
  "play-sa-key": "",
  "sms-partner-key": "",
  "sms-sender": "",
};

export type LocalMailbox = { sent: Mail[] };

/** Installs every fake. Returns the mailbox so the dev server can show sent emails. */
export function installLocalFakes(): LocalMailbox {
  assertLocal();
  for (const [k, v] of Object.entries(LOCAL_SECRETS)) setSecretOverride(k, v);
  setSigner(new LocalSigner());
  setBlobStore(new FileBlobStore(process.env.LOCAL_BLOB_DIR ?? join(process.cwd(), "dev", ".data", "blobs"), env.publicBaseUrl));
  setModelClient(fakeModel());
  setCeilingCheck(async () => false);
  setTts({ synthesize: async (text) => ({ audio: Buffer.alloc(24_000), durationMs: 1000 + text.length * 50 }) });
  setStt({ transcribe: async () => "" });
  setPlayClient(fakePlay());
  const mailbox = new MemoryMailer();
  setMailer({
    async send(m) {
      log("email (not sent)", { to: m.to, subject: m.subject });
      return mailbox.send(m);
    },
  });
  // Sign-in codes are printed to the API log instead of being emailed.
  setOtpProvider({ channel: "email", send: async (to, code) => log("sign-in code", { to, code }) });
  installLocalSenders();
  setAdminVerifier(async (token) => {
    if (token !== LOCAL_ADMIN_TOKEN) throw new Error("not the local admin token");
    return { oid: "local-owner", email: LOCAL_ADMIN_EMAIL, name: "Local owner" };
  });
  // The local owner always counts as freshly signed in.
  setIdTokenCheck(async (t) => {
    if (t !== LOCAL_ADMIN_TOKEN) throw new Error("not the local admin token");
    return { oid: "local-owner", authTime: Math.floor(Date.now() / 1000) };
  });
  return mailbox;
}

/** Push and SMS go to the log. Functions call this again after its own sender setup. */
export function installLocalSenders(): void {
  setPushSender({ enabled: async () => true, send: async (ids, m) => (log("push (not sent)", { devices: ids.length, title: m.title, deepLink: m.deepLink }), { id: `local-${Date.now()}` }) });
  setSmsSender({ enabled: async () => false, send: async () => ({ id: "" }) });
}

/** Creates the local database if it does not exist (the API then runs the normal migrations). */
export async function ensureLocalDatabase(): Promise<void> {
  assertLocal();
  for (let i = 0; ; i++) {
    try {
      const pool = await new sql.ConnectionPool(sqlConfig("master") as unknown as sql.config).connect();
      await pool.request().batch(`IF DB_ID('${env.sqlDatabase.replace(/[^A-Za-z0-9_]/g, "")}') IS NULL CREATE DATABASE [${env.sqlDatabase.replace(/[^A-Za-z0-9_]/g, "")}]`);
      await pool.close();
      return;
    } catch (e) {
      if (i >= 60) throw e;
      log("waiting for SQL Server", { attempt: i + 1 });
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

/** Seeds the fixture products (the same ones the tests use) the first time, so snaps work at once. */
export async function seedLocalData(): Promise<void> {
  const d = db();
  if ((await d.product.count()) > 0) return;
  const rows: Array<[number, string, string, string[], string]> = [
    [91, "B4-4561", "Flu-Cof Tablets", ["paracetamol", "pseudoephedrine", "chlorphenamine", "dextromethorphan"], "Tablets"],
    [105, "B4-6718", "Ibucap Cold & Flu Syrup", ["paracetamol", "phenylephrine", "chlorphenamine"], "Syrup"],
    [500, "04-6810", "Paracetamol Paediatric Syrup", ["paracetamol"], "Syrup"],
  ];
  for (const [greenbookId, nrn, name, ingredients, form] of rows) {
    const raw = JSON.stringify({ local: true, greenbookId });
    await d.product.create({ data: { greenbookId, nrn, nrnRaw: nrn, name, nameNorm: name.toLowerCase(), ingredients: JSON.stringify(ingredients), form, status: "Active", expiryDate: new Date("2029-12-31"), detailUrl: `${process.env.GREENBOOK_BASE ?? "http://sources:8090"}/products/details/${greenbookId}`, raw, contentHash: sha(raw), strength: null } });
  }
  log("seeded fixture products", { count: rows.length });
}

export { setDb };
