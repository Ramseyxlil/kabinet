// Family Care billing: plans, purchase verification, restore, sponsor codes.
// The app never shows or links to any payment outside Google Play.
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db } from "../lib/db.js";
import { HttpError, member, requireMember } from "../auth.js";
import { getControls, paywallOnFor } from "../lib/appControls.js";
import { myRow, requireFeature } from "../services/family.js";
import { familyCoverage } from "../services/entitlements.js";
import { redeemSponsorCode, syncPurchase } from "../services/billing.js";
import { PLAY_PACKAGE } from "../lib/play.js";

export async function billingRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireMember);

  /** Product and base plan ids for the Billing library. Prices come from Play on the phone. */
  app.get("/api/billing/plans", async (req) => {
    const d = db();
    const c = await getControls(d);
    const q = z.object({ familyId: z.string().uuid().optional() }).parse(req.query);
    const coverage = q.familyId ? (await myRow(d, q.familyId, member(req).sub), await familyCoverage(d, q.familyId)) : null;
    return {
      paywall: paywallOnFor(c, [member(req).sub]),
      productId: c.billing.productId,
      basePlans: c.billing.basePlans,
      trialDays: c.billing.trialDays,
      manageUrl: `https://play.google.com/store/account/subscriptions?sku=${encodeURIComponent(c.billing.productId)}&package=${PLAY_PACKAGE}`,
      // The Subscribe button shows only when the family is not covered.
      canSubscribe: coverage ? !coverage.covered || coverage.endingNotice : false,
      coverage,
    };
  });

  app.post("/api/billing/purchases", async (req) => {
    const c = member(req);
    const body = z.object({ familyId: z.string().uuid(), purchaseToken: z.string().min(10).max(2000) }).parse(req.body);
    const d = db();
    if (!paywallOnFor(await getControls(d), [c.sub])) throw new HttpError(503, "feature_off", "Subscriptions are not open yet.");
    await myRow(d, body.familyId, c.sub);
    const r = await syncPurchase(d, body.purchaseToken, { familyId: body.familyId, payerMemberId: c.sub });
    await d.auditLog.create({ data: { actor: `member:${c.sub}`, action: "billing.purchase", target: body.familyId, reason: r.subscription.state } }).catch(() => undefined);
    return { entitled: r.entitled, duplicate: r.duplicate, state: r.subscription.state, coverage: await familyCoverage(d, body.familyId) };
  });

  /** Restore: the app sends every token Play has for this Google account. */
  app.post("/api/billing/restore", async (req) => {
    const c = member(req);
    const body = z.object({ familyId: z.string().uuid(), purchaseTokens: z.array(z.string().min(10).max(2000)).max(10) }).parse(req.body);
    const d = db();
    await myRow(d, body.familyId, c.sub);
    const results = [];
    for (const t of body.purchaseTokens) {
      try {
        const r = await syncPurchase(d, t, { familyId: body.familyId, payerMemberId: c.sub });
        results.push({ state: r.subscription.state, entitled: r.entitled });
      } catch (e) {
        results.push({ error: e instanceof HttpError ? e.code : "verify_failed" });
      }
    }
    return { results, coverage: await familyCoverage(d, body.familyId) };
  });

  app.post("/api/billing/sponsor", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const c = member(req);
    const body = z.object({ familyId: z.string().uuid(), code: z.string().min(6).max(20) }).parse(req.body);
    const d = db();
    await requireFeature(req, d, "family_care");
    await myRow(d, body.familyId, c.sub);
    const r = await redeemSponsorCode(d, body.familyId, body.code, c.sub);
    await d.auditLog.create({ data: { actor: `member:${c.sub}`, action: "billing.sponsor_redeem", target: body.familyId } }).catch(() => undefined);
    return { ...r, coverage: await familyCoverage(d, body.familyId) };
  });
}
