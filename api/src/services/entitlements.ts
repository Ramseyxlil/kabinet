// Entitlements: who may use Family Care. The app only reads them from the API.
import type { Db } from "../lib/db.js";
import { getControls, paywallOnFor } from "../lib/appControls.js";

export const ENTITLEMENT_SOURCES = ["launch_free", "play_subscription", "promo", "sponsor", "admin_grant", "early_family"] as const;
export type EntitlementSource = (typeof ENTITLEMENT_SOURCES)[number];

export type Coverage = {
  covered: boolean;
  source: EntitlementSource | null;
  until: string | null;
  /** Display name of the family member who pays, never their Google account or card. */
  payerName: string | null;
  autoRenewing: boolean;
  paywall: boolean;
  endingNotice: boolean;
};

const live = (e: { endAt: Date | null; revokedAt: Date | null; startAt: Date }, now: Date) => !e.revokedAt && e.startAt.getTime() <= now.getTime() && (!e.endAt || e.endAt.getTime() > now.getTime());

/** Coverage for a family. With the paywall off, every family is covered. */
export async function familyCoverage(d: Db, familyId: string, now = new Date()): Promise<Coverage> {
  const controls = await getControls(d);
  const memberIds = (controls.features.paywall_family_care.allowList ?? []).length ? (await d.familyMember.findMany({ where: { familyId, leftAt: null } })).map((m) => m.memberId) : [];
  const paywall = paywallOnFor(controls, memberIds);
  const rows = await d.entitlement.findMany({ where: { familyId, entitlement: "family_care" } });
  const active = rows.filter((e) => live(e, now));
  // Prefer a paid subscription for "who pays", then the one that lasts longest.
  const rank = (e: (typeof rows)[number]) => (e.source === "play_subscription" ? 0 : e.source === "sponsor" ? 1 : 2);
  active.sort((a, b) => rank(a) - rank(b) || (b.endAt?.getTime() ?? Infinity) - (a.endAt?.getTime() ?? Infinity));
  const best = active[0];
  let payerName: string | null = null;
  let autoRenewing = false;
  if (best?.payerMemberId) {
    const fm = await d.familyMember.findFirst({ where: { familyId, memberId: best.payerMemberId } });
    payerName = fm?.displayName ?? null;
  }
  if (best?.subscriptionId) {
    const sub = await d.subscription.findFirst({ where: { id: best.subscriptionId } });
    autoRenewing = !!sub?.autoRenewing && ["ACTIVE", "IN_GRACE_PERIOD"].includes(sub.state);
  }
  const covered = !paywall || !!best;
  const until = best?.endAt ? best.endAt.toISOString() : null;
  // "Family Care ends on [date]. Anyone can take over." when a paid period will not renew.
  const endingNotice = paywall && !!best && !!best.endAt && !autoRenewing && best.source === "play_subscription";
  return { covered, source: (best?.source as EntitlementSource | undefined) ?? (paywall ? null : "launch_free"), until, payerName, autoRenewing, paywall, endingNotice };
}

export async function grantLaunchFree(d: Db, familyId: string): Promise<void> {
  const existing = await d.entitlement.findFirst({ where: { familyId, entitlement: "family_care", source: "launch_free" } });
  if (!existing) await d.entitlement.create({ data: { familyId, entitlement: "family_care", source: "launch_free", note: "Free at launch" } });
}

/**
 * The early families rule, applied when the paywall is switched on: launch_free families keep
 * Family Care forever (no change) or get N days from now.
 */
export async function applyEarlyFamiliesRule(d: Db, now = new Date()): Promise<{ mode: string; changed: number }> {
  const c = await getControls(d);
  if (c.billing.earlyFamilies.mode === "forever") return { mode: "forever", changed: 0 };
  const endAt = new Date(now.getTime() + c.billing.earlyFamilies.graceDays * 86_400_000);
  const r = await d.entitlement.updateMany({ where: { entitlement: "family_care", source: "launch_free", endAt: null, revokedAt: null }, data: { endAt } });
  return { mode: "grace", changed: r.count };
}
