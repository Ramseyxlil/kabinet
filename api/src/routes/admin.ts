import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getSecret, setSecret } from "../lib/azure.js";
import { blobs } from "../lib/blob.js";
import { db } from "../lib/db.js";
import { watDayKey } from "../lib/dates.js";
import { js, pj } from "../lib/json.js";
import { previewMatches } from "../lib/match.js";
import { approveAlert, retractAlert } from "../lib/alertActions.js";
import { normalizeBatch, normalizeNrn } from "../lib/nrn.js";
import { RULES, RULES_VERSION } from "../rules/engine.js";
import { HttpError, requireAdmin } from "../auth.js";

// Azure OpenAI gpt-4.1-mini Global Standard retail prices (USD per 1M tokens), from the Azure Retail Prices API.
export const TOKEN_PRICE = { input: 0.4, output: 1.6 };

const days = (n: number) => new Date(Date.now() - n * 86400_000);

export async function adminRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAdmin);

  app.get("/api/admin/me", async (req) => ({ admin: req.admin }));

  app.get("/api/admin/overview", async () => {
    const d = db();
    const [snaps7, snaps30, events30, wahRows, verdicts, top, usage] = await Promise.all([
      d.snap.findMany({ where: { createdAt: { gte: days(7) } }, select: { householdId: true, deviceId: true } }),
      d.snap.findMany({ where: { createdAt: { gte: days(30) }, status: "confirmed" }, select: { householdId: true, deviceId: true, verdict: true, productId: true } }),
      d.event.findMany({ where: { createdAt: { gte: days(30) }, type: { in: ["share", "verdict_view"] } }, select: { type: true, householdId: true, deviceId: true } }),
      d.event.findMany({ where: { createdAt: { gte: days(7) }, householdId: { not: null } }, select: { householdId: true }, distinct: ["householdId"] }),
      d.snap.groupBy({ by: ["verdict"], where: { createdAt: { gte: days(30) }, status: "confirmed" }, _count: { _all: true } }),
      d.snap.groupBy({ by: ["productId"], where: { createdAt: { gte: days(30) }, productId: { not: null } }, _count: { _all: true }, orderBy: { _count: { productId: "desc" } }, take: 10 }),
      d.usageDay.findUnique({ where: { day: watDayKey() } }),
    ]);
    const activeHouseholds = new Set([...snaps7.map((s) => s.householdId).filter(Boolean), ...wahRows.map((r) => r.householdId)]);
    const anonDevices = new Set(snaps7.filter((s) => !s.householdId).map((s) => s.deviceId));
    const hh30 = new Set(snaps30.map((s) => s.householdId ?? `d:${s.deviceId}`));
    const shares = events30.filter((e) => e.type === "share").length;

    // Retention: of households created 4 (or 12) weeks ago, the share active in the last 7 days.
    async function retention(weeks: number) {
      const cohort = await d.household.findMany({ where: { createdAt: { gte: days(weeks * 7 + 7), lt: days(weeks * 7) } }, select: { id: true } });
      if (!cohort.length) return null;
      const ids = cohort.map((c) => c.id);
      const active = await d.event.findMany({ where: { householdId: { in: ids }, createdAt: { gte: days(7) } }, select: { householdId: true }, distinct: ["householdId"] });
      const activeSnaps = await d.snap.findMany({ where: { householdId: { in: ids }, createdAt: { gte: days(7) } }, select: { householdId: true }, distinct: ["householdId"] });
      return new Set([...active, ...activeSnaps].map((x) => x.householdId)).size / ids.length;
    }
    const products = await d.product.findMany({ where: { id: { in: top.map((t) => t.productId!).filter(Boolean) } }, select: { id: true, name: true, nrn: true } });
    const prompt = usage?.promptTokens ?? 0;
    const completion = usage?.completionTokens ?? 0;
    return {
      weeklyActiveHouseholds: activeHouseholds.size,
      weeklyActiveAnonymousDevices: anonDevices.size,
      snapsPerHouseholdPerMonth: hh30.size ? snaps30.length / hh30.size : 0,
      shareRate: snaps30.length ? shares / snaps30.length : 0,
      retention4w: await retention(4),
      retention12w: await retention(12),
      verdictSplit: Object.fromEntries(verdicts.map((v) => [v.verdict ?? "none", v._count._all])),
      topProducts: top.map((t) => ({ ...products.find((p) => p.id === t.productId), count: t._count._all })),
      tokensToday: { prompt, completion, calls: usage?.calls ?? 0, usd: (prompt * TOKEN_PRICE.input + completion * TOKEN_PRICE.output) / 1e6 },
    };
  });

  // Alerts queue
  app.get("/api/admin/alerts", async (req) => {
    const { status } = z.object({ status: z.enum(["pending_review", "approved", "rejected", "skipped"]).default("pending_review") }).parse(req.query);
    const rows = await db().alert.findMany({ where: { status }, orderBy: { publishedAt: "desc" }, take: 200 });
    return { alerts: rows.map((a) => ({ ...a, bodyText: a.bodyText.slice(0, 4000), products: pj(a.products, []), nrns: pj(a.nrns, []), batches: pj(a.batches, []), manufacturers: pj(a.manufacturers, []), extracted: pj(a.extracted, null) })) };
  });

  const AlertEdit = z.object({
    products: z.array(z.object({ name: z.string(), nrn: z.string().nullable(), batches: z.array(z.string()), manufacturer: z.string().nullable() })).optional(),
    nrns: z.array(z.string().max(40)).max(200).optional(),
    batches: z.array(z.string().max(60)).max(500).optional(),
    manufacturers: z.array(z.string().max(200)).max(100).optional(),
    alertType: z.enum(["counterfeit", "recall", "unregistered", "substandard", "other"]).optional(),
    concernsNigeria: z.boolean().optional(),
    isMedicine: z.boolean().optional(),
  });

  app.patch("/api/admin/alerts/:id", async (req) => {
    const { id } = req.params as { id: string };
    const b = AlertEdit.parse(req.body);
    const a = await db().alert.update({
      where: { id },
      data: {
        ...(b.products ? { products: js(b.products) } : {}),
        ...(b.nrns ? { nrns: js(b.nrns.map((n) => normalizeNrn(n) ?? n.toUpperCase())) } : {}),
        ...(b.batches ? { batches: js(b.batches.map((x) => normalizeBatch(x) ?? x)) } : {}),
        ...(b.manufacturers ? { manufacturers: js(b.manufacturers) } : {}),
        ...(b.alertType ? { alertType: b.alertType } : {}),
        ...(b.concernsNigeria !== undefined ? { concernsNigeria: b.concernsNigeria } : {}),
        ...(b.isMedicine !== undefined ? { isMedicine: b.isMedicine } : {}),
      },
    });
    return { alert: a };
  });

  app.get("/api/admin/alerts/:id/preview", async (req) => {
    const { id } = req.params as { id: string };
    const a = await db().alert.findUnique({ where: { id } });
    if (!a) throw new HttpError(404, "alert_not_found");
    const matches = await previewMatches(db(), a);
    const packs = await db().pack.findMany({ where: { id: { in: matches.map((m) => m.packId) } }, select: { id: true, name: true, nrn: true, batch: true, householdId: true } });
    return { count: matches.length, households: new Set(matches.map((m) => m.householdId)).size, matches: matches.map((m) => ({ ...m, pack: packs.find((p) => p.id === m.packId) })) };
  });

  app.post("/api/admin/alerts/:id/approve", async (req) => {
    const { id } = req.params as { id: string };
    const d = db();
    const by = req.admin!.email ?? req.admin!.oid;
    const r = await approveAlert(d, id, by);
    await d.auditLog.create({ data: { actor: by, action: "alert_approve", target: id, reason: `${r.newMatches} matches, ${r.notified} notified` } });
    // A pending approval email for this alert is now settled.
    const pending = await d.approval.findFirst({ where: { refId: id, kind: "alert_approve", status: "pending" } });
    if (pending) await d.approval.update({ where: { id: pending.id }, data: { status: "approved", decidedAt: new Date(), decidedBy: by, decisionNote: "approved in admin" } });
    return { ok: true, alerts: 1, ...r };
  });

  app.post("/api/admin/alerts/:id/reject", async (req) => {
    const { id } = req.params as { id: string };
    await db().alert.update({ where: { id }, data: { status: "rejected", reviewedBy: req.admin!.email ?? req.admin!.oid, reviewedAt: new Date() } });
    await db().auditLog.create({ data: { actor: req.admin!.email ?? req.admin!.oid, action: "alert_reject", target: id } });
    return { ok: true };
  });

  app.post("/api/admin/alerts/:id/retract", async (req) => {
    const { id } = req.params as { id: string };
    const { reason } = z.object({ reason: z.string().min(3).max(500) }).parse(req.body);
    const by = req.admin!.email ?? req.admin!.oid;
    const r = await retractAlert(db(), id, by, reason);
    await db().auditLog.create({ data: { actor: by, action: "alert_retract", target: id, reason } });
    return { ok: true, ...r };
  });

  app.post("/api/admin/alerts/:id/reopen", async (req) => {
    const { id } = req.params as { id: string };
    await db().alert.update({ where: { id }, data: { status: "pending_review", reviewedAt: null, reviewedBy: null } });
    return { ok: true };
  });

  // Greenbook
  app.get("/api/admin/greenbook", async () => {
    const d = db();
    const [runs, products, leaflets, lastOk] = await Promise.all([
      d.syncRun.findMany({ orderBy: { startedAt: "desc" }, take: 40 }),
      d.product.count(),
      d.leafletText.groupBy({ by: ["status"], _count: { _all: true } }),
      d.syncRun.findFirst({ where: { kind: "greenbook", status: { in: ["ok", "partial"] } }, orderBy: { startedAt: "desc" } }),
    ]);
    const withSmpc = await d.product.count({ where: { smpcUrl: { not: null } } });
    return { productCount: products, withSmpc, leafletStatus: Object.fromEntries(leaflets.map((l) => [l.status, l._count._all])), lastSuccess: lastOk?.finishedAt ?? null, runs: runs.map((r) => ({ ...r, counts: pj(r.counts, {}), checkpoint: pj(r.checkpoint, null) })) };
  });

  app.get("/api/admin/products", async (req) => {
    const { q } = z.object({ q: z.string().max(100).default("") }).parse(req.query);
    const nrn = normalizeNrn(q);
    const rows = await db().product.findMany({
      where: q ? (nrn ? { nrn } : { OR: [{ name: { contains: q } }, { genericName: { contains: q } }] }) : {},
      include: { leaflet: { select: { status: true, method: true, chars: true } } },
      orderBy: { name: "asc" },
      take: 100,
    });
    return { products: rows.map((p) => ({ ...p, raw: undefined, ingredients: pj(p.ingredients, []) })) };
  });

  app.get("/api/admin/products/:id", async (req) => {
    const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
    const p = await db().product.findUnique({ where: { id }, include: { leaflet: true } });
    if (!p) throw new HttpError(404, "product_not_found");
    return { product: { ...p, raw: pj(p.raw, null), ingredients: pj(p.ingredients, []) } };
  });

  // Snaps
  app.get("/api/admin/snaps", async (req) => {
    const { verdict } = z.object({ verdict: z.enum(["green", "amber", "red"]).optional() }).parse(req.query);
    const rows = await db().snap.findMany({ where: verdict ? { verdict } : {}, orderBy: { createdAt: "desc" }, take: 100 });
    return {
      snaps: rows.map((s) => ({
        id: s.id,
        createdAt: s.createdAt,
        source: s.source,
        status: s.status,
        verdict: s.verdict,
        nrn: s.nrn,
        productId: s.productId,
        extracted: pj(s.extracted, null),
        confirmed: pj(s.confirmed, null),
        reasons: pj(s.reasons, []),
        timings: pj(s.timings, {}),
        tokens: s.promptTokens + s.completionTokens,
        cacheHit: s.cacheHit,
        hasPhotos: pj<string[]>(s.photoPaths, []).length > 0,
        signedIn: !!s.householdId,
      })),
    };
  });

  /** Photo thumbnails need a second click and every view is audit-logged. */
  app.post("/api/admin/snaps/:id/photos", async (req) => {
    const { id } = req.params as { id: string };
    const s = await db().snap.findUnique({ where: { id } });
    if (!s) throw new HttpError(404, "snap_not_found");
    await db().auditLog.create({ data: { actor: req.admin!.email ?? req.admin!.oid, action: "view_snap_photos", target: id } });
    const paths = pj<string[]>(s.photoPaths, []);
    return { urls: await Promise.all(paths.map((p) => blobs().readUrl("pack-photos", p, 5))) };
  });

  app.get("/api/admin/output-reports", async () => {
    const rows = await db().outputReport.findMany({ orderBy: { createdAt: "desc" }, take: 200 });
    return { reports: rows };
  });

  app.patch("/api/admin/output-reports/:id", async (req) => {
    const { id } = req.params as { id: string };
    const { status } = z.object({ status: z.enum(["open", "reviewed", "actioned"]) }).parse(req.body);
    return { report: await db().outputReport.update({ where: { id }, data: { status } }) };
  });

  /** Snapped NRNs that are not in the Greenbook, most-checked first. */
  app.get("/api/admin/amber-products", async () => {
    const rows = await db().$queryRawUnsafe<{ nrn: string; checks: number; lastSeen: Date; sampleName: string | null }[]>(
      `SELECT TOP 200 s.nrn, COUNT(*) AS checks, MAX(s.createdAt) AS lastSeen,
              MAX(JSON_VALUE(s.confirmed, '$.name')) AS sampleName
       FROM dbo.Snap s
       WHERE s.nrn IS NOT NULL AND s.productId IS NULL AND s.status = 'confirmed'
         AND NOT EXISTS (SELECT 1 FROM dbo.Product p WHERE p.nrn = s.nrn)
       GROUP BY s.nrn ORDER BY COUNT(*) DESC`,
    );
    return { products: rows.map((r) => ({ ...r, checks: Number(r.checks) })) };
  });

  app.get("/api/admin/rules", async () => ({ version: RULES_VERSION, rules: RULES }));

  app.get("/api/admin/deletion-requests", async () => ({ requests: await db().deletionRequest.findMany({ orderBy: { requestedAt: "desc" }, take: 200 }) }));

  app.get("/api/admin/audit", async () => ({ entries: await db().auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 200 }) }));

  // Config lives in Key Vault so the API and Functions read the same values.
  app.get("/api/admin/config", async () => ({
    snapsPerDay: Number(await getSecret("config-snaps-per-day", 0)),
    dailyTokenCeiling: Number(await getSecret("config-daily-token-ceiling", 0)),
  }));

  app.put("/api/admin/config", async (req) => {
    const b = z.object({ snapsPerDay: z.number().int().min(1).max(500), dailyTokenCeiling: z.number().int().min(0).max(1_000_000_000) }).parse(req.body);
    await setSecret("config-snaps-per-day", String(b.snapsPerDay));
    await setSecret("config-daily-token-ceiling", String(b.dailyTokenCeiling));
    await db().auditLog.create({ data: { actor: req.admin!.email ?? req.admin!.oid, action: "config_update", target: JSON.stringify(b) } });
    return { ok: true, ...b };
  });
}
