import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { blobs } from "../lib/blob.js";
import { env } from "../lib/config.js";
import { googleClientIds } from "../lib/google.js";
import { db } from "../lib/db.js";
import { js, pj } from "../lib/json.js";
import { ChecksPausedError, ensureTokenBudget } from "../lib/model.js";
import { renderShareCard } from "../lib/sharecard.js";
import { DISCLAIMER, type Verdict } from "../lib/verdict.js";
import { actor, HttpError, member, requireMember } from "../auth.js";
import { explainProduct } from "../services/explain.js";
import { triggerAgent } from "../lib/functionsClient.js";
import { getControls, resolveFeatures } from "../lib/appControls.js";

const recentCache = new Map<string, { at: number; body: unknown }>();
/** For tests. */
export function clearRecentAlertsCache(): void {
  recentCache.clear();
}

export const DANGER_SIGNS = {
  en: [
    "Cannot drink or breastfeed, or vomits everything",
    "Is confused, very sleepy or hard to wake",
    "Has a fit (convulsion)",
    "Is breathing fast or finding it hard to breathe",
  ],
  pcm: [
    "No fit drink anything or suck breast, or e dey vomit everything",
    "E dey confused, e too dey sleep, or e hard to wake am",
    "E dey jerk or shake (convulsion)",
    "E dey breathe fast or e hard am to breathe",
  ],
};

export const NAFDAC_CHANNELS = {
  web: "https://nafdac.medsafety.io/",
  adr: "https://vigiflow-eforms.who-umc.org/ng/adr",
  email: "sf.alert@nafdac.gov.ng",
  phone: "0800-162-3322",
};

export async function publicRoutes(app: FastifyInstance) {
  // Clinic view of a doctor visit card: no login, read only, 24 hours, revocable.
  app.get("/api/clinic/:token", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const { token } = req.params as { token: string };
    const { clinicCard } = await import("./care.js");
    const r = await clinicCard(db(), token);
    reply.header("Cache-Control", "no-store");
    if (!r) throw new HttpError(404, "card_not_available", "This card has ended or was stopped.");
    return r;
  });

  /** In-app feedback and "Report this": goes to Support in admin. No health data is asked for. */
  app.post("/api/support", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req) => {
    const b = z.object({ kind: z.enum(["feedback", "report", "bug"]).default("feedback"), subject: z.string().trim().min(3).max(200), body: z.string().trim().max(4000).optional(), errorCode: z.string().regex(/^K-[A-Z]{2,8}-[A-Z0-9]{1,12}$/).optional() }).parse(req.body);
    if (req.member?.sub) {
      const { activeRestriction } = await import("../agents/workers.js");
      const held = await activeRestriction(db(), req.member.sub, "support");
      if (held) throw new HttpError(429, "restricted", `${held.reason} You can appeal in Me, Account.`);
    }
    const t = await db().supportTicket.create({ data: { kind: b.kind, subject: b.subject, body: b.body ?? null, errorCode: b.errorCode ?? null, memberId: req.member?.sub ?? null } });
    // Safety principle 8: emergency words anywhere show the fixed card, before anyone reads the ticket.
    const { EMERGENCY_CARD, isEmergency } = await import("../services/emergency.js");
    return { ok: true, id: t.id, ...(isEmergency(`${b.subject} ${b.body ?? ""}`) ? { emergency: EMERGENCY_CARD } : {}) };
  });

  // `schema` lets the Functions deploy wait until the API has migrated the database.
  app.get("/api/health", async () => ({ ok: true, service: "kabinet-api", time: new Date().toISOString(), schema: (await import("../lib/migrate.js")).schemaVersion() }));

  /** Public sign-in settings for the admin SPA (not secrets). */
  // In the local dev stack (KABINET_LOCAL=1, never in production) Mission control signs in as the local owner.
  const localDev = process.env.KABINET_LOCAL === "1" && env.nodeEnv !== "production";
  app.get("/api/admin-config", async () => (localDev ? { local: true } : { tenantId: env.entraTenantId, clientId: env.entraAdminClientId, scope: `api://${env.entraAdminClientId}/admin.access` }));

  app.get("/api/config", async (req) => {
    let paused = false;
    try {
      await ensureTokenBudget();
    } catch (e) {
      paused = e instanceof ChecksPausedError;
    }
    const raw = await getControls(db()).catch(() => null);
    // Each caller gets on or off per feature; targeting (allow lists, rollout) never leaves the server.
    let who: { memberId: string | null; deviceId: string | null } = { memberId: null, deviceId: null };
    try {
      who = actor(req);
    } catch {
      // No device id (for example a health check): no targeting, flags at 100% still apply.
    }
    const appVersion = String(req.headers["x-app-version"] ?? "") || null;
    // The owner's phone sees the paywall before signing in too: a device an allow-listed account
    // has used counts as that account (so "Sign in to get Family Care" shows on it).
    let allowIds: string[] = [];
    const allow = raw?.features.paywall_family_care.allowList ?? [];
    if (raw && !raw.features.paywall_family_care.on && allow.length && who.deviceId && !who.memberId) {
      const used = await db().event.findFirst({ where: { deviceId: who.deviceId, memberId: { in: allow.filter((x) => /^[0-9a-f-]{36}$/i.test(x)) } }, select: { memberId: true } }).catch(() => null);
      if (used?.memberId) allowIds = [used.memberId];
    }
    const features = raw ? resolveFeatures(raw, { memberId: who.memberId, deviceId: who.deviceId, appVersion, allowIds }) : null;
    const controls = raw && features ? { ...raw, features } : null;
    // Signed-off v1.1.0 rules, so the app can hide anything that still waits for the pharmacist.
    const { approvedRules } = await import("../services/ruleGate.js");
    const approved = [...(await approvedRules(db()).catch(() => new Set<string>()))];
    return {
      controls,
      approvedRules: approved,
      languages: [
        { code: "en", name: "English", active: true },
        { code: "pcm", name: "Pidgin", active: true },
        { code: "yo", name: "Yorùbá", active: false },
        { code: "ha", name: "Hausa", active: false },
        { code: "ig", name: "Igbo", active: false },
      ],
      flags: { familyCare: features?.family_care.on ?? false, smsOtp: env.otpSmsEnabled },
      otpChannels: env.otpSmsEnabled ? ["sms", "email"] : ["email"],
      checksPaused: paused,
      disclaimer: DISCLAIMER,
      dangerSigns: DANGER_SIGNS,
      nafdac: NAFDAC_CHANNELS,
      playStoreUrl: env.playStoreUrl || null,
      brandCredit: env.brandCredit,
      sourceUrl: env.sourceUrl || null,
      // "Continue with Google" shows in the app only when an OAuth client is set up.
      googleClientId: googleClientIds()[0] ?? null,
      links: { privacy: `${env.publicBaseUrl}/privacy`, terms: `${env.publicBaseUrl}/terms`, deleteAccount: `${env.publicBaseUrl}/delete-account` },
    };
  });

  app.post("/api/explain/:productId", async (req) => {
    actor(req);
    const { productId } = z.object({ productId: z.coerce.number().int().positive() }).parse(req.params);
    const { lang } = z.object({ lang: z.enum(["en", "pcm"]).default("en") }).parse(req.query);
    const controls = await getControls(db());
    if (!controls.features.explanations.on) throw new HttpError(503, "feature_off", controls.features.explanations.message[lang]);
    const r = await explainProduct(db(), productId, lang);
    return { ...r, disclaimer: DISCLAIMER[lang] };
  });

  app.get("/api/alerts/recent", async (req) => {
    const q = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20), source: z.enum(["nafdac", "who"]).optional(), category: z.enum(["medicine", "food", "infant_formula", "cosmetic", "herbal", "other"]).optional() }).parse(req.query);
    // The same for everyone, and opened on every app start: served from memory for 30 seconds, so
    // a retracted alert still drops out within half a minute.
    const key = JSON.stringify(q);
    const hit = recentCache.get(key);
    if (hit && Date.now() - hit.at < 30_000) return hit.body;
    const body = await recentAlerts(q);
    if (recentCache.size > 50) recentCache.clear();
    recentCache.set(key, { at: Date.now(), body });
    return body;
  });

  async function recentAlerts(q: { limit: number; source?: "nafdac" | "who"; category?: string }) {
    const rows = await db().alert.findMany({ where: { status: "approved", ...(q.source ? { source: q.source } : {}), ...(q.category ? { productCategory: q.category } : {}) }, orderBy: { publishedAt: "desc" }, take: q.limit });
    // Retracted alerts have status "retracted", so they drop out of this list. Batches and makers let
    // the app match Home products on the phone (nothing about them is sent to the server).
    return {
      alerts: rows.map((a) => ({ id: a.id, title: a.title, publishedAt: a.publishedAt, alertType: a.alertType, sourceUrl: a.sourceUrl, source: a.source, productCategory: a.productCategory, products: pj(a.products, []), batches: pj(a.batches, []), manufacturers: pj(a.manufacturers, []) })),
    };
  }

  app.get("/api/alerts/:id", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const a = await db().alert.findFirst({ where: { id, status: "approved" } });
    if (!a) throw new HttpError(404, "alert_not_found");
    return {
      alert: { id: a.id, title: a.title, publishedAt: a.publishedAt, alertType: a.alertType, sourceUrl: a.sourceUrl, products: pj(a.products, []), nrns: pj(a.nrns, []), batches: pj(a.batches, []), bodyText: a.bodyText.slice(0, 6000) },
      nafdac: NAFDAC_CHANNELS,
    };
  });

  app.get("/api/alerts/mine", { preHandler: requireMember }, async (req) => {
    const c = member(req);
    const { since } = z.object({ since: z.string().datetime().optional() }).parse(req.query);
    const rows = await db().alertMatch.findMany({
      where: { householdId: c.hh, alert: { status: "approved" }, ...(since ? { createdAt: { gt: new Date(since) } } : {}) },
      include: { alert: true },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    const packs = await db().pack.findMany({ where: { id: { in: rows.map((r) => r.packId) } }, select: { id: true, name: true, personId: true, batch: true } });
    return {
      matches: rows.map((m) => ({
        id: m.id,
        matchedOn: m.matchedOn,
        createdAt: m.createdAt,
        seen: !!m.seenAt,
        pack: packs.find((p) => p.id === m.packId) ?? null,
        alert: { id: m.alert.id, title: m.alert.title, publishedAt: m.alert.publishedAt, alertType: m.alert.alertType, sourceUrl: m.alert.sourceUrl },
      })),
      serverTime: new Date().toISOString(),
    };
  });

  app.post("/api/alerts/mine/seen", { preHandler: requireMember }, async (req) => {
    const { ids } = z.object({ ids: z.array(z.string().uuid()).max(100) }).parse(req.body);
    await db().alertMatch.updateMany({ where: { id: { in: ids }, householdId: member(req).hh }, data: { seenAt: new Date() } });
    return { ok: true };
  });

  const EventIn = z.object({ type: z.string().regex(/^[a-z_]{2,40}$/), props: z.record(z.string(), z.union([z.string().max(200), z.number(), z.boolean(), z.null()])).default({}), at: z.string().datetime().optional() });

  app.post("/api/events", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req) => {
    const a = actor(req);
    const { events } = z.object({ events: z.array(EventIn).min(1).max(50) }).parse(req.body);
    const d = db();
    for (const e of events) {
      await d.event.create({ data: { householdId: a.householdId, memberId: a.memberId, deviceId: a.deviceId, type: e.type, props: js(e.props).slice(0, 2000), ...(e.at ? { createdAt: new Date(e.at) } : {}) } });
    }
    return { ok: true, count: events.length };
  });

  // Unexpected app errors: short codes only, so support can look up the code a user reads out.
  // The pattern checks keep out free text, field values and anything about health.
  const ClientErrorIn = z.object({
    code: z.string().regex(/^K-[A-Z]{2,8}-[A-Z0-9]{1,12}$/),
    // A screen name, or for a crash the first Kabinet code location ("screens/tabs:540"): code
    // locations only, never stack contents, field values or anything about health.
    screen: z.string().regex(/^[a-z_/]{2,40}(:\d{1,5})?$/),
    action: z.string().regex(/^[A-Z]{2,10}$/),
    status: z.number().int().min(0).max(999).optional(),
    appVersion: z.string().regex(/^\d+\.\d+\.\d+$/).optional(),
    // A short token for why (for Google sign-in, Google's own code such as 28444 or 10). Never free text.
    reason: z.string().regex(/^[a-z0-9_]{1,24}$/).optional(),
  });
  app.post("/api/client-errors", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req) => {
    const a = actor(req);
    const e = ClientErrorIn.parse(req.body);
    await db().clientError.create({ data: { code: e.code, screen: e.screen, action: e.action, status: e.status ?? null, appVersion: e.appVersion ?? null, householdId: a.householdId ?? null, deviceId: a.deviceId ?? null, memberId: a.memberId ?? null } });
    req.log.warn({ clientError: e.code, screen: e.screen, reason: e.reason ?? null, appVersion: e.appVersion ?? null }, "client error");
    return { ok: true };
  });

  app.post("/api/checkins", { preHandler: requireMember }, async (req) => {
    const c = member(req);
    const body = z.object({ packId: z.string().uuid(), day: z.number().int().min(1).max(30).default(3), answer: z.enum(["yes", "no", "not_sure"]) }).parse(req.body);
    const p = await db().pack.findFirst({ where: { id: body.packId, householdId: c.hh } });
    if (!p) throw new HttpError(404, "pack_not_found");
    await db().event.create({ data: { householdId: c.hh, memberId: c.sub, type: "checkin_answer", props: js({ packId: p.id, personId: p.personId, day: body.day, answer: body.answer }) } });
    return { escalate: body.answer !== "yes", dangerSigns: DANGER_SIGNS };
  });

  app.post("/api/output-reports", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const a = actor(req);
    const body = z.object({ kind: z.enum(["explanation", "verdict", "document", "alert", "other"]), refId: z.string().max(80).nullable().optional(), lang: z.enum(["en", "pcm"]).optional(), text: z.string().min(1).max(8000), reason: z.string().max(1000).optional() }).parse(req.body);
    const d = db();
    const r = await d.outputReport.create({ data: { householdId: a.householdId, deviceId: a.deviceId, kind: body.kind, refId: body.refId ?? null, lang: body.lang ?? null, text: body.text, reason: body.reason ?? null } });
    // Hide the reported explanation at once. The output report agent regenerates it.
    if (body.kind === "explanation" && body.refId && /^\d+$/.test(body.refId)) {
      await d.explainCache.updateMany({ where: { productId: Number(body.refId), lang: body.lang ?? "en" }, data: { hidden: true, hiddenReason: `reported ${r.id}` } });
    }
    triggerAgent({ agent: "output-report" });
    return { ok: true, id: r.id };
  });

  app.post("/api/nafdac-reports", { preHandler: requireMember }, async (req) => {
    const c = member(req);
    const body = z.object({ packId: z.string().uuid().nullable().optional(), alertId: z.string().uuid().nullable().optional(), text: z.string().min(10).max(5000) }).parse(req.body);
    const r = await db().nafdacReportDraft.create({ data: { householdId: c.hh, packId: body.packId ?? null, alertId: body.alertId ?? null, text: body.text } });
    // v1 does not send anything to NAFDAC. The app opens NAFDAC's own channel with this text copied.
    return { id: r.id, text: body.text, channels: NAFDAC_CHANNELS };
  });

  async function sharingOn() {
    const c = await getControls(db());
    if (!c.features.sharing.on) throw new HttpError(503, "feature_off", c.features.sharing.message.en);
  }

  async function card(res: { productName: string; verdict: Verdict; expiry: Date | null }) {
    await sharingOn();
    return renderShareCard({ productName: res.productName, verdict: res.verdict, expiry: res.expiry ? res.expiry.toISOString().slice(0, 7) : null, installUrl: env.playStoreUrl || env.publicBaseUrl });
  }

  app.get("/api/share-card/:packId", { preHandler: requireMember }, async (req, reply) => {
    const { packId } = z.object({ packId: z.string().uuid() }).parse(req.params);
    const p = await db().pack.findFirst({ where: { id: packId, householdId: member(req).hh, deletedAt: null } });
    if (!p) throw new HttpError(404, "pack_not_found");
    const png = await card({ productName: p.name, verdict: p.verdict as Verdict, expiry: p.expiryDate });
    await blobs().put("share-cards", `${p.id}.png`, png, "image/png").catch(() => undefined);
    return reply.type("image/png").header("Cache-Control", "private, max-age=300").send(png);
  });

  /** Share card for a check that was not saved to a cabinet (first check, no account). */
  app.get("/api/share-card/snap/:snapId", async (req, reply) => {
    const a = actor(req);
    const { snapId } = z.object({ snapId: z.string().uuid() }).parse(req.params);
    const s = await db().snap.findUnique({ where: { id: snapId } });
    if (!s || !((s.householdId && s.householdId === a.householdId) || (s.deviceId && s.deviceId === a.deviceId)) || !s.verdict) throw new HttpError(404, "snap_not_found");
    const f = pj<{ name?: string | null; expiryDate?: string | null }>(s.confirmed, {});
    const { parsePackDate } = await import("../lib/dates.js");
    const png = await card({ productName: f.name ?? "A medicine", verdict: s.verdict as Verdict, expiry: parsePackDate(f.expiryDate)?.date ?? null });
    return reply.type("image/png").header("Cache-Control", "private, max-age=300").send(png);
  });
}
