// Google Play Developer API from Azure. Preferred: workload identity federation (the App Service
// managed identity token is exchanged at Google STS, then a service account is impersonated), so no
// key file exists. Fallback: a service account key stored only in Key Vault ("play-sa-key").
import { importPKCS8, SignJWT } from "jose";
import { azureCredential, getSecret } from "./azure.js";

export const PLAY_PACKAGE = process.env.PLAY_PACKAGE ?? "com.stonfagames.kabinet";
const SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const BASE = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PLAY_PACKAGE}`;

export type SubscriptionV2 = {
  subscriptionState: string;
  latestOrderId?: string;
  linkedPurchaseToken?: string;
  regionCode?: string;
  startTime?: string;
  testPurchase?: Record<string, never>;
  acknowledgementState?: string;
  externalAccountIdentifiers?: { obfuscatedExternalAccountId?: string; obfuscatedExternalProfileId?: string };
  lineItems?: Array<{ productId: string; expiryTime?: string; autoRenewingPlan?: { autoRenewEnabled?: boolean }; offerDetails?: { basePlanId?: string; offerId?: string } }>;
};

export interface PlayClient {
  getSubscription(token: string): Promise<SubscriptionV2>;
  acknowledge(productId: string, token: string): Promise<void>;
  /** Revokes access now and refunds in full (double payment). */
  revokeAndRefund(token: string): Promise<void>;
  /** Read-only check: the subscription products of the app (monetization.subscriptions.list). */
  listSubscriptions(): Promise<{ status: number; products: string[]; plans?: PlayPlan[]; error?: string }>;
  /** Each base plan's price per region. */
  getPrices(productId: string): Promise<PlanPrice[]>;
  /** Sets one region's price of a base plan for new subscribers (existing ones keep theirs). */
  setPrice(productId: string, basePlanId: string, regionCode: string, amount: number, currencyCode: string): Promise<{ before: PlanPrice | null; after: PlanPrice }>;
}

export type PlanPrice = { basePlanId: string; regionCode: string; currencyCode: string; amount: number };

type Money = { currencyCode: string; units?: string; nanos?: number };
const toAmount = (m: Money) => Number(m.units ?? 0) + (m.nanos ?? 0) / 1e9;
const toMoney = (amount: number, currencyCode: string): Money => {
  const units = Math.floor(amount);
  return { currencyCode, units: String(units), nanos: Math.round((amount - units) * 1e9) };
};

/** One subscription product as Play Console has it: base plans and offers (read-only check). */
export type PlayPlan = {
  productId: string;
  basePlans: Array<{ id: string; state?: string; autoRenewing: boolean }>;
  offers: Array<{ basePlanId: string; offerId: string; state?: string; phases: string[]; error?: string }>;
};

let cached: { token: string; until: number } | undefined;

async function federatedToken(): Promise<string> {
  const provider = process.env.GOOGLE_WIF_PROVIDER; // //iam.googleapis.com/projects/N/locations/global/workloadIdentityPools/P/providers/R
  const sa = process.env.GOOGLE_PLAY_SA; // <name>@<google-project>.iam.gserviceaccount.com
  if (!provider || !sa) throw new Error("play_not_configured");
  const azure = await azureCredential().getToken(`${process.env.GOOGLE_WIF_AZURE_AUDIENCE ?? "api://AzureADTokenExchange"}/.default`);
  if (!azure) throw new Error("no azure token for google");
  const sts = await fetch("https://sts.googleapis.com/v1/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      audience: provider,
      scope: "https://www.googleapis.com/auth/cloud-platform",
      requested_token_type: "urn:ietf:params:oauth:token-type:access_token",
      subject_token_type: "urn:ietf:params:oauth:token-type:jwt",
      subject_token: azure.token,
    }),
  });
  if (!sts.ok) {
    // The Azure token's issuer, audience and subject (no secret) and Google's reason, for setup checks.
    const claims = JSON.parse(Buffer.from(azure.token.split(".")[1] ?? "", "base64url").toString("utf8") || "{}") as Record<string, unknown>;
    throw new Error(`google sts HTTP ${sts.status}: ${(await sts.text()).slice(0, 300)} | azure token iss=${claims.iss} aud=${claims.aud} sub=${claims.sub}`);
  }
  const stsText = await sts.text();
  if (!stsText) throw new Error(`google sts HTTP ${sts.status}: empty body`);
  const fed = (JSON.parse(stsText) as { access_token: string }).access_token;
  const imp = await fetch(`https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(sa)}:generateAccessToken`, {
    method: "POST",
    headers: { Authorization: `Bearer ${fed}`, "Content-Type": "application/json" },
    body: JSON.stringify({ scope: [SCOPE], lifetime: "3600s" }),
  });
  const impText = await imp.text();
  if (!imp.ok || !impText) throw new Error(`google impersonation HTTP ${imp.status}: ${impText.slice(0, 300) || "empty body"}`);
  return (JSON.parse(impText) as { accessToken: string }).accessToken;
}

async function keyVaultToken(): Promise<string> {
  const raw = await getSecret("play-sa-key");
  const key = JSON.parse(raw) as { client_email: string; private_key: string; token_uri?: string };
  const now = Math.floor(Date.now() / 1000);
  const jwt = await new SignJWT({ scope: SCOPE })
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer(key.client_email)
    .setAudience(key.token_uri ?? "https://oauth2.googleapis.com/token")
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(await importPKCS8(key.private_key, "RS256"));
  const r = await fetch(key.token_uri ?? "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }),
  });
  if (!r.ok) throw new Error(`google oauth HTTP ${r.status}`);
  return ((await r.json()) as { access_token: string }).access_token;
}

async function accessToken(): Promise<string> {
  if (cached && cached.until > Date.now() + 60_000) return cached.token;
  const token = process.env.GOOGLE_WIF_PROVIDER ? await federatedToken() : await keyVaultToken();
  cached = { token, until: Date.now() + 50 * 60_000 };
  return token;
}

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const r = await fetch(`${BASE}${path}`, { ...init, headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
  if (!r.ok) throw new Error(`play HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r;
}

class GooglePlay implements PlayClient {
  async listSubscriptions() {
    const r = await fetch(`${BASE}/subscriptions`, { headers: { Authorization: `Bearer ${await accessToken()}` } });
    const text = await r.text();
    if (!r.ok) return { status: r.status, products: [], error: text.slice(0, 300) };
    // An app with no subscription products can answer with an empty body.
    type Phase = { duration?: string; regionalConfigs?: Array<{ free?: object }>; otherRegionsConfig?: { free?: object } };
    const j = (text ? JSON.parse(text) : {}) as {
      subscriptions?: Array<{ productId: string; basePlans?: Array<{ basePlanId: string; state?: string; autoRenewingBasePlanType?: object }> }>;
    };
    const subs = j.subscriptions ?? [];
    const plans: PlayPlan[] = [];
    for (const s of subs) {
      const plan: PlayPlan = {
        productId: s.productId,
        basePlans: (s.basePlans ?? []).map((b) => ({ id: b.basePlanId, state: b.state, autoRenewing: !!b.autoRenewingBasePlanType })),
        offers: [],
      };
      // "-" lists the offers of every base plan of the product.
      const o = await fetch(`${BASE}/subscriptions/${encodeURIComponent(s.productId)}/basePlans/-/offers`, { headers: { Authorization: `Bearer ${await accessToken()}` } });
      const ot = await o.text();
      if (!o.ok) plan.offers.push({ basePlanId: "-", offerId: "-", phases: [], error: `HTTP ${o.status}: ${ot.slice(0, 200)}` });
      else {
        const oj = (ot ? JSON.parse(ot) : {}) as { subscriptionOffers?: Array<{ basePlanId: string; offerId: string; state?: string; phases?: Phase[] }> };
        for (const x of oj.subscriptionOffers ?? []) {
          const phases = (x.phases ?? []).map((p) => `${p.duration ?? "?"}${p.regionalConfigs?.[0]?.free || p.otherRegionsConfig?.free ? " free" : ""}`);
          plan.offers.push({ basePlanId: x.basePlanId, offerId: x.offerId, state: x.state, phases });
        }
      }
      plans.push(plan);
    }
    return { status: r.status, products: subs.map((x) => x.productId), plans };
  }
  async getPrices(productId: string): Promise<PlanPrice[]> {
    const sub = (await (await call(`/subscriptions/${encodeURIComponent(productId)}`)).json()) as { basePlans?: Array<{ basePlanId: string; regionalConfigs?: Array<{ regionCode: string; price: Money }> }> };
    return (sub.basePlans ?? []).flatMap((b) => (b.regionalConfigs ?? []).map((r) => ({ basePlanId: b.basePlanId, regionCode: r.regionCode, currencyCode: r.price.currencyCode, amount: toAmount(r.price) })));
  }
  async setPrice(productId: string, basePlanId: string, regionCode: string, amount: number, currencyCode: string) {
    const path = `/subscriptions/${encodeURIComponent(productId)}`;
    const sub = (await (await call(path)).json()) as { basePlans?: Array<{ basePlanId: string; regionalConfigs?: Array<{ regionCode: string; price: Money }> }> } & Record<string, unknown>;
    const plan = (sub.basePlans ?? []).find((b) => b.basePlanId === basePlanId);
    if (!plan) throw new Error(`no base plan ${basePlanId}`);
    const cfg = (plan.regionalConfigs ?? []).find((r) => r.regionCode === regionCode);
    const before = cfg ? { basePlanId, regionCode, currencyCode: cfg.price.currencyCode, amount: toAmount(cfg.price) } : null;
    if (cfg) cfg.price = toMoney(amount, currencyCode);
    else (plan.regionalConfigs ??= []).push({ regionCode, price: toMoney(amount, currencyCode) });
    await call(`${path}?updateMask=basePlans&regionsVersion.version=2022%2F02`, { method: "PATCH", body: JSON.stringify(sub) });
    return { before, after: { basePlanId, regionCode, currencyCode, amount } };
  }
  async getSubscription(token: string) {
    return (await (await call(`/purchases/subscriptionsv2/tokens/${encodeURIComponent(token)}`)).json()) as SubscriptionV2;
  }
  async acknowledge(productId: string, token: string) {
    await call(`/purchases/subscriptions/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}:acknowledge`, { method: "POST", body: "{}" });
  }
  async revokeAndRefund(token: string) {
    try {
      await call(`/purchases/subscriptionsv2/tokens/${encodeURIComponent(token)}:revoke`, { method: "POST", body: JSON.stringify({ revocationContext: { fullRefund: {} } }) });
    } catch {
      await call(`/purchases/subscriptionsv2/tokens/${encodeURIComponent(token)}:revoke`, { method: "POST", body: JSON.stringify({ revocationContext: { proratedRefund: {} } }) });
    }
  }
}

let client: PlayClient | undefined;
export function play(): PlayClient {
  client ??= new GooglePlay();
  return client;
}
export function setPlayClient(c: PlayClient): void {
  client = c;
}

// ---------------- Releases (FORGE): internal testing first, then production at 100% ----------------
// Rule for every release: internal testing first, every test green, then production at 100% (never
// staged). Production is an owner approval (FORGE's release.production is level 3).

export type TrackRelease = { name?: string; versionCodes?: string[]; status: string; userFraction?: number };

/** Every track and its releases (read only). */
export async function listTracks(): Promise<Array<{ track: string; releases: TrackRelease[] }>> {
  const edit = (await (await call(`/edits`, { method: "POST", body: "{}" })).json()) as { id: string };
  try {
    const r = (await (await call(`/edits/${edit.id}/tracks`)).json()) as { tracks?: Array<{ track: string; releases?: TrackRelease[] }> };
    return (r.tracks ?? []).map((t) => ({ track: t.track, releases: t.releases ?? [] }));
  } finally {
    await call(`/edits/${edit.id}`, { method: "DELETE" }).catch(() => undefined);
  }
}

/** The store listing and contact details as Play has them (read only, checked before a release). */
export async function readListing(): Promise<{ listings: unknown; details: unknown }> {
  const edit = (await (await call(`/edits`, { method: "POST", body: "{}" })).json()) as { id: string };
  try {
    const listings = await (await call(`/edits/${edit.id}/listings`)).json();
    const details = await (await call(`/edits/${edit.id}/details`)).json();
    return { listings, details };
  } finally {
    await call(`/edits/${edit.id}`, { method: "DELETE" }).catch(() => undefined);
  }
}

/** The APKs Play generated and signed for a version (read only): the signing certificate's SHA-256,
 * and the universal APK's download id. Used to check "Continue with Google" against the Android
 * OAuth client, which must carry the Play app signing certificate. */
export async function generatedApks(versionCode: number): Promise<{ certificateSha256Hash?: string; universalDownloadId?: string }[]> {
  const r = (await (await call(`/generatedApks/${versionCode}`)).json()) as { generatedApks?: Array<{ certificateSha256Hash?: string; generatedUniversalApk?: { downloadId?: string } }> };
  return (r.generatedApks ?? []).map((g) => ({ certificateSha256Hash: g.certificateSha256Hash, universalDownloadId: g.generatedUniversalApk?.downloadId }));
}

/** Downloads a Play-signed universal APK (read only). */
export async function downloadGeneratedApk(versionCode: number, downloadId: string): Promise<Uint8Array> {
  const r = await call(`/generatedApks/${versionCode}/downloads/${encodeURIComponent(downloadId)}:download?alt=media`);
  return new Uint8Array(await r.arrayBuffer());
}

/** The highest version code on any track, so a new build can be numbered above it. */
export async function highestVersionCode(): Promise<number> {
  let max = 0;
  for (const t of await listTracks()) for (const r of t.releases) for (const v of r.versionCodes ?? []) max = Math.max(max, Number(v));
  return max;
}

/**
 * Uploads an app bundle and releases it on one track in a single edit. Production is always a full
 * rollout ("completed"), never staged. Returns the version code Play assigned.
 */
export async function releaseBundle(aab: Uint8Array, track: "internal" | "production", name: string, notes: string): Promise<{ versionCode: number }> {
  const edit = (await (await call(`/edits`, { method: "POST", body: "{}" })).json()) as { id: string };
  const up = await fetch(`https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/${PLAY_PACKAGE}/edits/${edit.id}/bundles?uploadType=media`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/octet-stream" },
    body: aab as unknown as BodyInit,
  });
  if (!up.ok) {
    await call(`/edits/${edit.id}`, { method: "DELETE" }).catch(() => undefined);
    throw new Error(`play bundle upload HTTP ${up.status}: ${(await up.text()).slice(0, 300)}`);
  }
  const { versionCode } = (await up.json()) as { versionCode: number };
  await call(`/edits/${edit.id}/tracks/${track}`, {
    method: "PUT",
    body: JSON.stringify({ track, releases: [{ name, versionCodes: [String(versionCode)], status: "completed", releaseNotes: [{ language: "en-US", text: notes.slice(0, 500) }] }] }),
  });
  await call(`/edits/${edit.id}:commit`, { method: "POST", body: "{}" });
  return { versionCode };
}

/** Moves an existing build (already uploaded) to production at 100%. */
export async function promoteToProduction(versionCode: number, name: string, notes: string): Promise<void> {
  const edit = (await (await call(`/edits`, { method: "POST", body: "{}" })).json()) as { id: string };
  await call(`/edits/${edit.id}/tracks/production`, {
    method: "PUT",
    body: JSON.stringify({ track: "production", releases: [{ name, versionCodes: [String(versionCode)], status: "completed", releaseNotes: [{ language: "en-US", text: notes.slice(0, 500) }] }] }),
  });
  await call(`/edits/${edit.id}:commit`, { method: "POST", body: "{}" });
}
