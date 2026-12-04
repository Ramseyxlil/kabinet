// Admin v1.1.0 sections: Today, users and families, flags, money, rules sign-off, support,
// quality, costs and security. Roles: owner (everything), pharmacist (rules only), support (no
// health data, no money, flags or rules). Every change is written to the audit log.
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { db } from "../lib/db.js";
import { js, pj } from "../lib/json.js";
import { azureCredential, getSecret } from "../lib/azure.js";
import { decryptField } from "../lib/crypto.js";
import { watDayKey } from "../lib/dates.js";
import { mail, emailHtml } from "../lib/mailer.js";
import { FEATURES, getControls, saveControls, type AppControls } from "../lib/appControls.js";
import { HttpError, requireAdmin } from "../auth.js";
import { RULES, RULES_VERSION } from "../rules/engine.js";
import { RULES_V2_VERSION, v2RuleCatalogue } from "../rules/extras.js";
import { clearRuleGateCache } from "../services/ruleGate.js";
import { recheckAll } from "../services/clash.js";
import { familyCoverage, applyEarlyFamiliesRule } from "../services/entitlements.js";
import { createSponsorBatch } from "../services/billing.js";
import { TOKEN_PRICE } from "./admin.js";
import { play } from "../lib/play.js";

export const BUDGET_USD = 70;
const days = (n: number) => new Date(Date.now() - n * 86_400_000);

async function audit(req: FastifyRequest, action: string, target: string | null, reason?: string | null) {
  await db().auditLog.create({ data: { actor: req.admin?.email ?? req.admin?.oid ?? "admin", action, target, reason: reason?.slice(0, 1000) ?? null } });
}

export async function monthToDateCost(): Promise<number | null> {
  const sub = process.env.AZURE_SUBSCRIPTION_ID;
  if (!sub) return null;
  const rg = process.env.AZURE_RESOURCE_GROUP;
  if (!rg) return null;
  const tok = await azureCredential().getToken("https://management.azure.com/.default");
  const r = await fetch(`https://management.azure.com/subscriptions/${sub}/resourceGroups/${rg}/providers/Microsoft.CostManagement/query?api-version=2023-11-01`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tok!.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ type: "ActualCost", timeframe: "MonthToDate", dataset: { granularity: "None", aggregation: { totalCost: { name: "Cost", function: "Sum" } }, grouping: [{ type: "Dimension", name: "ServiceName" }] } }),
  }).catch(() => null);
  if (!r?.ok) return null;
  const j = (await r.json()) as { properties: { rows: unknown[][] } };
  return (j.properties?.rows ?? []).reduce((s, row) => s + Number(row[0] ?? 0), 0);
}

/**
 * Azure cost this month by service. Cost Management allows only a few queries a minute (it answered
 * 429 to PILOT while the ops agent was also asking), so the last answer is kept for two hours and
 * used, with its age, when a live query is refused.
 */
export async function costByService(): Promise<Array<{ service: string; usd: number }> | null> {
  const { getState, setState } = await import("../lib/agents.js");
  const d = db();
  const cached = await getState<{ at: string; rows: Array<{ service: string; usd: number }> } | null>(d, "cost-by-service", null).catch(() => null);
  if (cached && Date.now() - new Date(cached.at).getTime() < 2 * 3600_000) return cached.rows;
  const live = await costByServiceLive();
  if (live) {
    await setState(d, "cost-by-service", { at: new Date().toISOString(), rows: live }).catch(() => undefined);
    return live;
  }
  return cached?.rows ?? null;
}

async function costByServiceLive(): Promise<Array<{ service: string; usd: number }> | null> {
  const sub = process.env.AZURE_SUBSCRIPTION_ID;
  if (!sub) return null;
  const rg = process.env.AZURE_RESOURCE_GROUP;
  if (!rg) return null;
  const tok = await azureCredential().getToken("https://management.azure.com/.default").catch(() => null);
  if (!tok) return null;
  const r = await fetch(`https://management.azure.com/subscriptions/${sub}/resourceGroups/${rg}/providers/Microsoft.CostManagement/query?api-version=2023-11-01`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tok.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ type: "ActualCost", timeframe: "MonthToDate", dataset: { granularity: "None", aggregation: { totalCost: { name: "Cost", function: "Sum" } }, grouping: [{ type: "Dimension", name: "ServiceName" }] } }),
  }).catch(() => null);
  if (!r?.ok) return null;
  const j = (await r.json()) as { properties: { rows: unknown[][] } };
  return (j.properties?.rows ?? []).map((row) => ({ service: String(row[1]), usd: Math.round(Number(row[0]) * 100) / 100 }));
}

const FlagIn = z.object({
  on: z.boolean(),
  rolloutPct: z.number().int().min(0).max(100).optional(),
  minAppVersion: z.string().regex(/^\d+\.\d+\.\d+$/).nullable().optional(),
  allowList: z.array(z.string().uuid()).max(200).optional(),
  message: z.object({ en: z.string().min(1).max(300), pcm: z.string().min(1).max(300) }).optional(),
});

export async function adminV2Routes(app: FastifyInstance) {
  app.addHook("preHandler", requireAdmin);

  app.get("/api/admin/v2/me", async (req) => ({ admin: req.admin, role: req.adminRole }));

  // ---------------- 1. Today ----------------
  app.get("/api/admin/v2/today", async (req) => {
    const d = db();
    const [dayEvents, weekEvents, monthEvents, snapsToday, verdicts, checkins, families, subs, errors24, approvals, pendingRules, failedAgents, openSupport, usage] = await Promise.all([
      d.event.findMany({ where: { createdAt: { gte: days(1) } }, select: { householdId: true, deviceId: true }, distinct: ["householdId", "deviceId"] }),
      d.event.findMany({ where: { createdAt: { gte: days(7) } }, select: { householdId: true, deviceId: true }, distinct: ["householdId", "deviceId"] }),
      d.event.findMany({ where: { createdAt: { gte: days(30) } }, select: { householdId: true, deviceId: true }, distinct: ["householdId", "deviceId"] }),
      d.snap.count({ where: { createdAt: { gte: new Date(`${watDayKey()}T00:00:00+01:00`) } } }),
      d.snap.groupBy({ by: ["verdict"], where: { createdAt: { gte: days(7) }, status: "confirmed" }, _count: { _all: true } }),
      d.event.count({ where: { type: "checkin", createdAt: { gte: days(7) } } }),
      d.family.count({ where: { deletedAt: null } }),
      d.subscription.count({ where: { state: { in: ["ACTIVE", "IN_GRACE_PERIOD", "CANCELED"] }, expiryAt: { gt: new Date() } } }),
      d.clientError.count({ where: { createdAt: { gte: days(1) } } }),
      d.approval.count({ where: { status: "pending" } }),
      d.ruleSignoff.count({ where: { status: "approved" } }),
      d.agentRun.count({ where: { outcome: "failed", startedAt: { gte: days(1) } } }),
      d.supportTicket.count({ where: { status: { in: ["open", "waiting"] } } }),
      d.usageDay.findUnique({ where: { day: watDayKey() } }),
    ]);
    const key = (e: { householdId: string | null; deviceId: string | null }) => e.householdId ?? e.deviceId ?? "";
    const uniq = (l: Array<{ householdId: string | null; deviceId: string | null }>) => new Set(l.map(key)).size;
    const pending = v2RuleCatalogue().length - pendingRules;
    const cost = req.adminRole === "owner" ? await monthToDateCost().catch(() => null) : null;
    return {
      active: { day: uniq(dayEvents), week: uniq(weekEvents), month: uniq(monthEvents) },
      snapsToday,
      verdictSplit7d: Object.fromEntries(verdicts.map((v) => [v.verdict ?? "none", v._count._all])),
      checkins7d: checkins,
      families,
      subscribers: subs,
      appErrors24h: errors24,
      spend: req.adminRole === "owner" ? { todayTokensUsd: usage ? Math.round(((usage.promptTokens * TOKEN_PRICE.input + usage.completionTokens * TOKEN_PRICE.output) / 1e6) * 100) / 100 : 0, monthUsd: cost, budgetUsd: BUDGET_USD } : null,
      needsYou: [
        ...(approvals ? [{ kind: "approvals", count: approvals, label: `${approvals} approvals waiting` }] : []),
        ...(pending > 0 ? [{ kind: "rules", count: pending, label: `${pending} rules waiting for pharmacist sign-off` }] : []),
        ...(failedAgents ? [{ kind: "agents", count: failedAgents, label: `${failedAgents} agent runs failed in 24 hours` }] : []),
        ...(openSupport ? [{ kind: "support", count: openSupport, label: `${openSupport} support tickets open` }] : []),
      ],
    };
  });

  // ---------------- 2. Users and families ----------------
  app.get("/api/admin/v2/users/:id", async (req) => {
    const { id } = req.params as { id: string };
    const d = db();
    const m = await d.member.findUnique({ where: { id } });
    if (!m) throw new HttpError(404, "user_not_found");
    const devices = await d.pushDevice.findMany({ where: { memberId: id } });
    const rows = await d.familyMember.findMany({ where: { memberId: id, leftAt: null } });
    const families = [];
    for (const r of rows) {
      const f = await d.family.findFirst({ where: { id: r.familyId, deletedAt: null } });
      if (!f) continue;
      const ents = await d.entitlement.findMany({ where: { familyId: f.id } });
      families.push({ id: f.id, name: f.name, role: r.role, people: await d.familyMember.count({ where: { familyId: f.id, leftAt: null } }), coverage: await familyCoverage(d, f.id), entitlements: ents.map((e) => ({ id: e.id, source: e.source, startAt: e.startAt, endAt: e.endAt, revokedAt: e.revokedAt, note: e.note })) });
    }
    return {
      user: { id: m.id, householdId: m.householdId, channel: m.channel, appVersion: m.appVersion, createdAt: m.createdAt, lastSeenAt: m.lastSeenAt, suspended: !!m.suspendedAt, isReviewer: m.isReviewer },
      devices: devices.map((x) => ({ platform: x.platform, appVersion: x.appVersion, createdAt: x.createdAt, disabled: !!x.disabledAt })),
      families,
    };
  });

  app.post("/api/admin/v2/families/:id/entitlements", async (req) => {
    const { id } = req.params as { id: string };
    const b = z.object({ action: z.enum(["grant", "remove"]), until: z.string().datetime().nullable().optional(), note: z.string().min(3).max(300), entitlementId: z.string().uuid().optional() }).parse(req.body);
    const d = db();
    if (!(await d.family.findFirst({ where: { id } }))) throw new HttpError(404, "family_not_found");
    if (b.action === "grant") {
      await d.entitlement.create({ data: { familyId: id, entitlement: "family_care", source: "admin_grant", endAt: b.until ? new Date(b.until) : null, note: b.note } });
    } else {
      if (!b.entitlementId) throw new HttpError(400, "entitlement_required");
      await d.entitlement.updateMany({ where: { id: b.entitlementId, familyId: id, revokedAt: null }, data: { revokedAt: new Date(), note: b.note } });
    }
    await audit(req, `entitlement.${b.action}`, id, b.note);
    return { coverage: await familyCoverage(d, id) };
  });

  // ---------------- 3. Feature flags ----------------
  app.get("/api/admin/v2/flags", async () => {
    const c = await getControls(db(), 0);
    return { features: c.features, maintenance: c.maintenance, minVersion: c.minVersion, latestVersion: c.latestVersion, all: FEATURES };
  });

  app.put("/api/admin/v2/flags/:name", async (req) => {
    const { name } = req.params as { name: string };
    if (!(FEATURES as readonly string[]).includes(name)) throw new HttpError(404, "unknown_flag");
    const b = FlagIn.parse(req.body);
    const d = db();
    const c = await getControls(d, 0);
    const before = c.features[name as keyof AppControls["features"]];
    const next: AppControls = { ...c, features: { ...c.features, [name]: { ...before, ...b } } };
    await saveControls(d, next);
    await audit(req, "flag.update", name, JSON.stringify({ before: { on: before.on, rolloutPct: before.rolloutPct, minAppVersion: before.minAppVersion }, after: b }));
    // Turning the paywall on applies the early families rule.
    if (name === "paywall_family_care" && b.on && !before.on) {
      const r = await applyEarlyFamiliesRule(d);
      await audit(req, "billing.early_families", null, JSON.stringify(r));
    }
    return { flag: next.features[name as keyof AppControls["features"]] };
  });

  /** Kill switch: every optional v1.1.0 feature off at once. Checks, verdicts and reminders stay on. */
  app.post("/api/admin/v2/flags/kill-switch", async (req) => {
    const b = z.object({ confirm: z.literal("TURN OFF") }).parse(req.body);
    const d = db();
    const c = await getControls(d, 0);
    const keep = new Set(["snaps", "explanations", "documents", "signups", "sharing", "notify_push", "notify_sms", "notify_email"]);
    const features = Object.fromEntries(Object.entries(c.features).map(([k, f]) => [k, keep.has(k) ? f : { ...f, on: false }])) as AppControls["features"];
    await saveControls(d, { ...c, features });
    await audit(req, "flag.kill_switch", null, b.confirm);
    return { ok: true };
  });

  // ---------------- 4. Money ----------------
  app.get("/api/admin/v2/money", async () => {
    const d = db();
    const c = await getControls(d, 0);
    const subs = await d.subscription.findMany({});
    const months = new Map<string, { new: number; cancelled: number; refunded: number }>();
    for (const s of subs) {
      const m = s.createdAt.toISOString().slice(0, 7);
      const row = months.get(m) ?? { new: 0, cancelled: 0, refunded: 0 };
      row.new++;
      if (s.state === "CANCELED" || s.state === "EXPIRED") row.cancelled++;
      if (s.state === "REFUNDED" || s.state === "DUPLICATE_REFUNDED") row.refunded++;
      months.set(m, row);
    }
    const active = subs.filter((s) => ["ACTIVE", "IN_GRACE_PERIOD", "CANCELED"].includes(s.state) && s.expiryAt && s.expiryAt > new Date()).length;
    const batches = await d.sponsorBatch.findMany({ orderBy: { createdAt: "desc" } });
    const sponsors = [];
    for (const b of batches) sponsors.push({ ...b, redeemed: await d.sponsorCode.count({ where: { batchId: b.id, redeemedFamilyId: { not: null } } }) });
    return {
      paywall: c.features.paywall_family_care.on,
      billing: c.billing,
      activeSubscribers: active,
      byRegion: Object.entries(subs.reduce<Record<string, number>>((a, s) => ({ ...a, [s.regionCode ?? "?"]: (a[s.regionCode ?? "?"] ?? 0) + 1 }), {})),
      months: [...months.entries()].sort().map(([month, v]) => ({ month, ...v, churn: v.new ? Math.round((v.cancelled / v.new) * 100) / 100 : 0 })),
      sponsors,
      // Revenue amounts come from the Play Console financial reports; Kabinet stores no card or payment data.
      playConsole: "https://play.google.com/console/developers",
    };
  });

  app.put("/api/admin/v2/money/billing", async (req) => {
    const b = z.object({
      productId: z.string().min(1).max(100),
      basePlans: z.object({ monthly: z.string().min(1).max(100), yearly: z.string().min(1).max(100) }),
      trialDays: z.number().int().min(0).max(90),
      earlyFamilies: z.object({ mode: z.enum(["forever", "grace"]), graceDays: z.number().int().min(0).max(365) }),
      listPrices: z.record(z.string(), z.object({ monthly: z.string().max(30), yearly: z.string().max(30) })),
    }).parse(req.body);
    const d = db();
    const c = await getControls(d, 0);
    await saveControls(d, { ...c, billing: b });
    await audit(req, "billing.settings", null, JSON.stringify({ before: c.billing, after: b }));
    return { billing: b };
  });

  /** Play base-plan prices per region (owner only; support and pharmacists never see money). */
  app.get("/api/admin/v2/money/prices", async () => {
    const c = await getControls(db(), 0);
    return { productId: c.billing.productId, prices: await play().getPrices(c.billing.productId) };
  });

  /**
   * Changes one region's price for new subscribers through the Play Developer API. Existing
   * subscribers keep their price (Play's legacy price cohort). The owner types the new price
   * with its currency, for example "NGN 2000", to confirm. This never turns the paywall on.
   */
  app.put("/api/admin/v2/money/prices", async (req) => {
    const b = z.object({
      basePlanId: z.enum(["monthly", "yearly"]),
      regionCode: z.string().regex(/^[A-Z]{2}$/),
      currencyCode: z.string().regex(/^[A-Z]{3}$/),
      amount: z.number().positive().max(10_000_000),
      confirm: z.string(),
    }).parse(req.body);
    if (b.confirm.trim() !== `${b.currencyCode} ${b.amount}`) throw new HttpError(400, "type_the_price", `Type "${b.currencyCode} ${b.amount}" to confirm.`);
    const c = await getControls(db(), 0);
    const r = await play().setPrice(c.billing.productId, b.basePlanId, b.regionCode, b.amount, b.currencyCode);
    await audit(req, "billing.price", `${c.billing.productId}/${b.basePlanId}/${b.regionCode}`, JSON.stringify(r));
    return r;
  });

  app.post("/api/admin/v2/sponsors", async (req) => {
    const b = z.object({ sponsorName: z.string().min(2).max(120), seats: z.number().int().min(1).max(5000), endsAt: z.string().datetime() }).parse(req.body);
    const r = await createSponsorBatch(db(), { sponsorName: b.sponsorName, seats: b.seats, endsAt: new Date(b.endsAt), createdBy: req.admin?.email ?? "admin" });
    await audit(req, "sponsor.create", r.batchId, `${b.sponsorName}, ${b.seats} seats`);
    // Codes are shown once, here, as CSV. Only their hashes are stored.
    return { batchId: r.batchId, csv: `code,sponsor,ends\n${r.codes.map((c) => `${c},${b.sponsorName.replace(/,/g, " ")},${b.endsAt.slice(0, 10)}`).join("\n")}\n` };
  });

  app.post("/api/admin/v2/sponsors/:id/revoke", async (req) => {
    const { id } = req.params as { id: string };
    const b = z.object({ confirm: z.string().min(2) }).parse(req.body);
    const d = db();
    const batch = await d.sponsorBatch.findFirst({ where: { id } });
    if (!batch) throw new HttpError(404, "batch_not_found");
    if (b.confirm !== batch.sponsorName) throw new HttpError(400, "type_the_name", "Type the sponsor name to confirm.");
    await d.sponsorBatch.update({ where: { id }, data: { revokedAt: new Date() } });
    const codes = await d.sponsorCode.findMany({ where: { batchId: id, redeemedFamilyId: { not: null } } });
    for (const c of codes) await d.entitlement.updateMany({ where: { familyId: c.redeemedFamilyId!, source: "sponsor", revokedAt: null }, data: { revokedAt: new Date(), note: `Sponsor batch revoked` } });
    await audit(req, "sponsor.revoke", id, batch.sponsorName);
    return { ok: true, families: codes.length };
  });

  // ---------------- 5. Rules and content ----------------
  app.get("/api/admin/v2/rules", async () => {
    const d = db();
    const signoffs = await d.ruleSignoff.findMany({ where: { version: String(RULES_V2_VERSION) } });
    return {
      v1: { version: RULES_VERSION, rules: RULES.map((r) => ({ id: r.id, severity: r.severity, description: r.description, text: r.text, reviewStatus: r.reviewStatus })) },
      v2: {
        version: RULES_V2_VERSION,
        rules: v2RuleCatalogue().map((r) => {
          const s = signoffs.find((x) => x.ruleId === r.id);
          return { ...r, status: s?.status ?? "pending", signedBy: s?.signedBy ?? null, signedAt: s?.signedAt ?? null, note: s?.note ?? null };
        }),
      },
    };
  });

  app.post("/api/admin/v2/rules/:id/signoff", async (req) => {
    const { id } = req.params as { id: string };
    const b = z.object({ status: z.enum(["approved", "rejected", "pending"]), note: z.string().max(1000).optional() }).parse(req.body);
    if (!v2RuleCatalogue().some((r) => r.id === id)) throw new HttpError(404, "unknown_rule");
    const d = db();
    const version = String(RULES_V2_VERSION);
    const existing = await d.ruleSignoff.findFirst({ where: { ruleId: id, version } });
    const data = { status: b.status, signedBy: req.admin?.email ?? null, signedAt: new Date(), note: b.note ?? null };
    if (existing) await d.ruleSignoff.update({ where: { id: existing.id }, data });
    else await d.ruleSignoff.create({ data: { ruleId: id, version, ...data } });
    clearRuleGateCache();
    await audit(req, "rule.signoff", id, `${b.status}${b.note ? `: ${b.note}` : ""}`);
    // Clash notes depend on signed-off rules: re-check every cabinet in the background.
    if (id.startsWith("G6PD_")) void recheckAll(d).catch(() => undefined);
    return { ok: true };
  });

  // ---------------- 9. Support ----------------
  app.get("/api/admin/v2/support", async (req) => {
    const q = z.object({ status: z.enum(["open", "waiting", "closed"]).optional(), code: z.string().max(40).optional() }).parse(req.query);
    const rows = await db().supportTicket.findMany({ where: { ...(q.status ? { status: q.status } : {}), ...(q.code ? { errorCode: q.code } : {}) }, orderBy: { createdAt: "desc" }, take: 200 });
    return { tickets: rows.map((t) => ({ ...t, replies: pj(t.replies, []) })) };
  });

  app.post("/api/admin/v2/support/:id/reply", async (req) => {
    const { id } = req.params as { id: string };
    const b = z.object({ body: z.string().min(2).max(4000).optional(), status: z.enum(["open", "waiting", "closed"]) }).parse(req.body);
    const d = db();
    const t = await d.supportTicket.findFirst({ where: { id } });
    if (!t) throw new HttpError(404, "ticket_not_found");
    const replies = pj<Array<{ by: string; at: string; body: string }>>(t.replies, []);
    if (b.body) {
      const m = t.memberId ? await d.member.findUnique({ where: { id: t.memberId } }) : null;
      const to = m && m.channel === "email" ? await decryptField(m.identityEnc).catch(() => null) : null;
      if (!to) throw new HttpError(400, "no_email", "This ticket has no email address to reply to.");
      await mail().send({ to, subject: `Re: ${t.subject}`, text: b.body, html: emailHtml({ heading: "Kabinet support", paragraphs: b.body.split(/\n+/), footer: "Reply to this email if you need more help." }) });
      replies.push({ by: req.admin?.email ?? "support", at: new Date().toISOString(), body: b.body });
    }
    await d.supportTicket.update({ where: { id }, data: { status: b.status, replies: js(replies) } });
    await audit(req, "support.reply", id, b.status);
    return { ok: true };
  });

  /**
   * What ECHO sees for a support chat or ticket (the asker's own situation as plain facts), and what
   * it would reply now to its last message, or to ?text=. Read only: no fix runs, nothing is saved.
   */
  app.get("/api/admin/v2/support/:id/echo", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const q = z.object({ text: z.string().trim().min(1).max(2000).optional() }).parse(req.query);
    const d = db();
    const t = await d.supportTicket.findUnique({ where: { id } });
    if (!t) throw new HttpError(404, "ticket_not_found");
    const { echoContext, echoRespond, factLines } = await import("../agents/echo.js");
    const m = t.memberId ? await d.member.findUnique({ where: { id: t.memberId } }) : null;
    const who = { memberId: t.memberId, householdId: m?.householdId ?? null, deviceId: t.deviceId };
    const ctx = await echoContext(d, who);
    const msgs = pj<Array<{ by: string; body: string; at: string }>>(t.replies, []);
    const lastUser = [...msgs].reverse().find((x) => x.by === "user");
    const text = q.text ?? lastUser?.body ?? t.subject;
    const history = q.text ? msgs : msgs.slice(0, lastUser ? msgs.lastIndexOf(lastUser) : msgs.length);
    const r = await echoRespond(d, { text, history, who, ctx, dryRun: true, chatId: t.id });
    await audit(req, "support.echo_view", id, null);
    return { facts: factLines(ctx), context: ctx, question: text, reply: r };
  });

  /** ECHO on a made-up message and situation, for the release test. Dry run: no fix runs, nothing is saved. */
  app.post("/api/admin/v2/echo/try", async (req) => {
    const b = z
      .object({
        text: z.string().trim().min(1).max(2000),
        history: z.array(z.object({ by: z.string().max(20), body: z.string().max(2000) })).max(20).default([]),
        context: z.record(z.string(), z.unknown()).default({}),
        expect: z.string().max(500).optional(),
      })
      .parse(req.body);
    const { baseContext, echoJudge, echoRespond, factLines } = await import("../agents/echo.js");
    const ctx = baseContext(new Date(), b.context as never);
    const r = await echoRespond(db(), { text: b.text, history: b.history, who: { memberId: null, householdId: null, deviceId: null }, ctx, dryRun: true });
    const facts = factLines(ctx);
    const judge = b.expect ? await echoJudge(b.text, facts, r.body, b.expect).catch((e) => ({ error: String(e) })) : null;
    return { reply: r, facts, judge };
  });

  app.get("/api/admin/v2/errors", async (req) => {
    const q = z.object({ code: z.string().regex(/^K-[A-Z]{2,8}-[A-Z0-9]{1,12}$/).optional() }).parse(req.query);
    const d = db();
    if (q.code) {
      const rows = await d.clientError.findMany({ where: { code: q.code }, orderBy: { createdAt: "desc" }, take: 100 });
      return { rows: rows.map((r) => ({ code: r.code, screen: r.screen, action: r.action, status: r.status, appVersion: r.appVersion, at: r.createdAt })) };
    }
    const rows = await d.clientError.findMany({ where: { createdAt: { gte: days(7) } }, take: 5000 });
    const top = Object.entries(rows.reduce<Record<string, number>>((a, r) => ({ ...a, [r.code]: (a[r.code] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]).slice(0, 30);
    return { top: top.map(([code, count]) => ({ code, count })) };
  });

  // ---------------- 10. Quality ----------------
  app.get("/api/admin/v2/quality", async () => {
    const d = db();
    const c = await getControls(d, 0);
    const members = await d.member.findMany({ where: { deletedAt: null, lastSeenAt: { gte: days(30) } }, select: { appVersion: true } });
    const adoption = Object.entries(members.reduce<Record<string, number>>((a, m) => ({ ...a, [m.appVersion ?? "unknown"]: (a[m.appVersion ?? "unknown"] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]);
    const errors = await d.clientError.count({ where: { createdAt: { gte: days(7) } } });
    return { minVersion: c.minVersion, latestVersion: c.latestVersion, adoption: adoption.map(([version, count]) => ({ version, count })), appErrors7d: errors, appInsights: "Crash and latency charts are in Application Insights (link in Costs)." };
  });

  app.put("/api/admin/v2/quality/versions", async (req) => {
    const b = z.object({ minVersion: z.string().regex(/^\d+\.\d+\.\d+$/), latestVersion: z.string().regex(/^\d+\.\d+\.\d+$/) }).parse(req.body);
    const d = db();
    const c = await getControls(d, 0);
    await saveControls(d, { ...c, minVersion: b.minVersion, latestVersion: b.latestVersion });
    await audit(req, "quality.versions", null, JSON.stringify({ before: { minVersion: c.minVersion, latestVersion: c.latestVersion }, after: b }));
    return { ok: true };
  });

  // ---------------- 11. Costs ----------------
  app.get("/api/admin/v2/costs", async () => {
    const d = db();
    const month = new Date().toISOString().slice(0, 7);
    const usage = await d.usageDay.findMany({ where: { day: { startsWith: month } } });
    const prompt = usage.reduce((s, u) => s + u.promptTokens, 0);
    const completion = usage.reduce((s, u) => s + u.completionTokens, 0);
    const emails = await d.notificationSend.count({ where: { channel: "email", status: "sent", createdAt: { gte: new Date(`${month}-01T00:00:00Z`) } } });
    const services = await costByService();
    const total = services ? services.reduce((s, x) => s + x.usd, 0) : null;
    const now = new Date();
    const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
    const forecast = total === null ? null : Math.round((total / Math.max(now.getUTCDate() - 1 + now.getUTCHours() / 24, 0.5)) * daysInMonth * 100) / 100;
    return {
      budgetUsd: BUDGET_USD,
      monthToDateUsd: total,
      forecastUsd: forecast,
      alertAt80: forecast !== null && forecast >= BUDGET_USD * 0.8,
      byService: services,
      byFeature: { openAiTokensUsd: Math.round(((prompt * TOKEN_PRICE.input + completion * TOKEN_PRICE.output) / 1e6) * 100) / 100, emailsSent: emails },
    };
  });

  // ---------------- 12. Security ----------------
  app.get("/api/admin/v2/roles", async () => ({ roles: await db().adminRole.findMany({}), owners: (await getSecret("admin-emails")).split(",").map((s) => s.trim()).filter(Boolean) }));

  app.post("/api/admin/v2/roles", async (req) => {
    const b = z.object({ email: z.string().email().max(200), role: z.enum(["pharmacist", "support"]) }).parse(req.body);
    const email = b.email.toLowerCase();
    await db().adminRole.upsert({ where: { email }, create: { email, role: b.role }, update: { role: b.role } });
    await audit(req, "role.grant", email, b.role);
    return { ok: true };
  });

  app.delete("/api/admin/v2/roles/:email", async (req) => {
    const { email } = req.params as { email: string };
    await db().adminRole.deleteMany({ where: { email: email.toLowerCase() } });
    await audit(req, "role.remove", email, null);
    return { ok: true };
  });

  app.get("/api/admin/v2/audit.csv", async (req, reply) => {
    const q = z.object({ q: z.string().max(100).optional() }).parse(req.query);
    const rows = await db().auditLog.findMany({ where: q.q ? { OR: [{ actor: { contains: q.q } }, { action: { contains: q.q } }, { target: { contains: q.q } }] } : {}, orderBy: { createdAt: "desc" }, take: 5000 });
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    reply.header("Content-Type", "text/csv; charset=utf-8").header("Content-Disposition", "attachment; filename=kabinet-audit.csv");
    return `when,who,action,target,detail\n${rows.map((r) => [r.createdAt.toISOString(), r.actor, r.action, r.target, r.reason].map(esc).join(",")).join("\n")}\n`;
  });

}
