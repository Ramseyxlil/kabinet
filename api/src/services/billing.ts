// Family Care subscriptions. Google Play is the source of truth: every purchase and every
// real-time notification is re-read with purchases.subscriptionsv2 before anything changes.
import type { Db } from "../lib/db.js";
import { decryptField, encryptField, randomToken, sha256 } from "../lib/crypto.js";
import { play, type SubscriptionV2 } from "../lib/play.js";
import { notifyHousehold } from "../lib/notify.js";
import { HttpError } from "../auth.js";
import { getControls } from "../lib/appControls.js";

/** States that give access. A cancelled subscription keeps access until it expires. */
const ENTITLED = new Set(["ACTIVE", "IN_GRACE_PERIOD", "CANCELED"]);

export function stateOf(s: SubscriptionV2): string {
  return (s.subscriptionState ?? "SUBSCRIPTION_STATE_UNSPECIFIED").replace(/^SUBSCRIPTION_STATE_/, "");
}

function lineOf(s: SubscriptionV2) {
  const items = [...(s.lineItems ?? [])].sort((a, b) => new Date(b.expiryTime ?? 0).getTime() - new Date(a.expiryTime ?? 0).getTime());
  return items[0];
}

async function tellFamily(d: Db, familyId: string, key: string, title: { en: string; pcm: string }, body: { en: string; pcm: string }) {
  const rows = await d.familyMember.findMany({ where: { familyId, leftAt: null } });
  const households = [...new Set(rows.filter((r) => r.memberId).map((r) => r.householdId))];
  for (const hh of households) await notifyHousehold(d, { householdId: hh, type: "family_billing", priority: "normal", title, body, dedupeKey: `${key}:${hh}`, deepLink: `kabinet://family/${familyId}` }).catch(() => undefined);
}

const fmtDate = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Lagos" });

/**
 * Reads one purchase token from Play and brings our rows in line: the subscription, the family's
 * play_subscription entitlement, and a duplicate payment check. `hint` is the family and payer the
 * app said it bought for; the family must match obfuscatedExternalAccountId.
 */
export async function syncPurchase(d: Db, token: string, hint?: { familyId: string; payerMemberId: string }, now = new Date()) {
  const s = await play().getSubscription(token);
  const familyId = s.externalAccountIdentifiers?.obfuscatedExternalAccountId ?? null;
  if (!familyId) throw new HttpError(422, "purchase_not_for_a_family");
  if (hint && hint.familyId !== familyId) throw new HttpError(422, "purchase_family_mismatch");
  const fam = await d.family.findFirst({ where: { id: familyId } });
  if (!fam) throw new HttpError(404, "family_not_found");
  const line = lineOf(s);
  const productId = line?.productId ?? "";
  const controls = await getControls(d);
  if (productId !== controls.billing.productId) throw new HttpError(422, "unknown_product");
  const state = stateOf(s);
  const expiryAt = line?.expiryTime ? new Date(line.expiryTime) : null;
  const tokenHash = sha256(token);
  let sub = await d.subscription.findUnique({ where: { purchaseTokenHash: tokenHash } });
  const isNew = !sub;
  const payerMemberId = sub?.payerMemberId ?? hint?.payerMemberId ?? null;
  if (!payerMemberId) throw new HttpError(404, "purchase_not_found");

  // An upgrade or a resubscribe replaces an earlier token: that one stops counting.
  if (s.linkedPurchaseToken) {
    const old = await d.subscription.findUnique({ where: { purchaseTokenHash: sha256(s.linkedPurchaseToken) } });
    if (old && old.state !== "REPLACED") {
      await d.subscription.update({ where: { id: old.id }, data: { state: "REPLACED" } });
      await d.entitlement.updateMany({ where: { subscriptionId: old.id, revokedAt: null }, data: { revokedAt: now, note: "Replaced by a newer purchase" } });
    }
  }

  const data = { productId, basePlanId: line?.offerDetails?.basePlanId ?? null, familyId, state, expiryAt, autoRenewing: !!line?.autoRenewingPlan?.autoRenewEnabled, regionCode: s.regionCode ?? null, linkedTokenHash: s.linkedPurchaseToken ? sha256(s.linkedPurchaseToken) : null, lastEventAt: now };
  sub = sub
    ? await d.subscription.update({ where: { id: sub.id }, data })
    : await d.subscription.create({ data: { ...data, purchaseTokenHash: tokenHash, purchaseTokenEnc: await encryptField(token), payerMemberId } });

  // Two members paid at once: keep the first, refund and revoke the second, tell both.
  if (isNew && ENTITLED.has(state)) {
    const others = await d.subscription.findMany({ where: { familyId, id: { not: sub.id } } });
    // A replaced token was marked REPLACED above, so only a separate live purchase counts here.
    const first = others.find((o) => ENTITLED.has(o.state) && !!o.expiryAt && o.expiryAt.getTime() > now.getTime());
    if (first) {
      await play().revokeAndRefund(token);
      sub = await d.subscription.update({ where: { id: sub.id }, data: { state: "DUPLICATE_REFUNDED", expiryAt: now } });
      const both = [first.payerMemberId, payerMemberId];
      for (const m of both) {
        const mem = await d.member.findUnique({ where: { id: m }, select: { householdId: true } });
        if (mem) await notifyHousehold(d, { householdId: mem.householdId, type: "family_billing", priority: "normal", title: { en: "Family Care was paid twice", pcm: "Two people pay for Family Care" }, body: { en: "Two people in your family paid at the same time. We kept the first payment and refunded the second in full.", pcm: "Two people for your family pay the same time. We keep the first one and return the second money complete." }, dedupeKey: `dup:${sub.id}:${m}` }).catch(() => undefined);
      }
      return { subscription: sub, entitled: false, duplicate: true };
    }
  }

  if (s.acknowledgementState === "ACKNOWLEDGEMENT_STATE_PENDING" && ENTITLED.has(state)) await play().acknowledge(productId, token).catch(() => undefined);

  const entitled = ENTITLED.has(state) && !!expiryAt && expiryAt.getTime() > now.getTime();
  const ent = await d.entitlement.findFirst({ where: { subscriptionId: sub.id } });
  if (entitled) {
    if (ent) await d.entitlement.update({ where: { id: ent.id }, data: { endAt: expiryAt, revokedAt: null } });
    else await d.entitlement.create({ data: { familyId, entitlement: "family_care", source: "play_subscription", endAt: expiryAt, payerMemberId: sub.payerMemberId, subscriptionId: sub.id } });
  } else if (ent && !ent.revokedAt) {
    // On hold, paused, expired: access ends now. Play keeps trying to collect while on hold.
    await d.entitlement.update({ where: { id: ent.id }, data: { revokedAt: now } });
  }
  return { subscription: sub, entitled, duplicate: false };
}

/** Real-time developer notification types for subscriptions. */
export const RTDN_TYPES: Record<number, string> = {
  1: "RECOVERED", 2: "RENEWED", 3: "CANCELED", 4: "PURCHASED", 5: "ON_HOLD", 6: "IN_GRACE_PERIOD", 7: "RESTARTED",
  8: "PRICE_CHANGE_CONFIRMED", 9: "DEFERRED", 10: "PAUSED", 11: "PAUSE_SCHEDULE_CHANGED", 12: "REVOKED", 13: "EXPIRED",
  19: "PRICE_CHANGE_UPDATED", 20: "PENDING_PURCHASE_CANCELED",
};

export type Rtdn = {
  packageName?: string;
  eventTimeMillis?: string;
  subscriptionNotification?: { notificationType: number; purchaseToken: string; subscriptionId?: string };
  voidedPurchaseNotification?: { purchaseToken: string; orderId?: string; productType?: number; refundType?: number };
  testNotification?: { version: string };
};

/** What one RTDN push did. No purchase token, order id or person: only the kind and the outcome. */
export function rtdnSummary(n: Rtdn, handled: string, messageId?: string): Record<string, string> {
  const kind = n.testNotification ? "test" : n.voidedPurchaseNotification ? "voided" : n.subscriptionNotification ? "subscription" : "other";
  const type = n.subscriptionNotification ? RTDN_TYPES[n.subscriptionNotification.notificationType] ?? `TYPE_${n.subscriptionNotification.notificationType}` : undefined;
  return { msg: "rtdn", handled, kind, ...(type ? { type } : {}), ...(messageId ? { messageId: messageId.slice(0, 40) } : {}) };
}

/**
 * Keeps a row per handled RTDN (Event type play_rtdn). Function logs can be lost when a fresh
 * instance is recycled before telemetry is sent, so the database is the record of delivery.
 */
export async function recordRtdn(d: Db, summary: Record<string, string>): Promise<void> {
  await d.event.create({ data: { type: "play_rtdn", props: JSON.stringify(summary).slice(0, 2000) } });
}

/** The latest handled RTDN pushes, newest first (for the read-only Play check). */
export async function recentRtdn(d: Db, take = 10): Promise<Array<Record<string, string>>> {
  const rows = await d.event.findMany({ where: { type: "play_rtdn" }, orderBy: { createdAt: "desc" }, take });
  return rows.map((r) => ({ at: r.createdAt.toISOString(), ...(JSON.parse(r.props) as Record<string, string>) }));
}

/** Handles one decoded RTDN message. Unknown tokens (bought outside a family) are ignored. */
export async function handleRtdn(d: Db, n: Rtdn, now = new Date()): Promise<{ handled: string }> {
  if (n.testNotification) return { handled: "test" };
  if (n.packageName && n.packageName !== (process.env.PLAY_PACKAGE ?? "com.stonfagames.kabinet")) return { handled: "other_package" };
  if (n.voidedPurchaseNotification) {
    const sub = await d.subscription.findUnique({ where: { purchaseTokenHash: sha256(n.voidedPurchaseNotification.purchaseToken) } });
    if (!sub) return { handled: "unknown_token" };
    await d.subscription.update({ where: { id: sub.id }, data: { state: "REFUNDED", lastEventAt: now } });
    await d.entitlement.updateMany({ where: { subscriptionId: sub.id, revokedAt: null }, data: { revokedAt: now, note: "Refunded" } });
    return { handled: "refunded" };
  }
  const sn = n.subscriptionNotification;
  if (!sn) return { handled: "ignored" };
  const type = RTDN_TYPES[sn.notificationType] ?? `TYPE_${sn.notificationType}`;
  const known = await d.subscription.findUnique({ where: { purchaseTokenHash: sha256(sn.purchaseToken) } });
  if (!known && type !== "PURCHASED") return { handled: "unknown_token" };
  if (!known) {
    // A purchase the app has not reported yet: the app sends it with the payer; Play tells us the family.
    return { handled: "awaiting_app" };
  }
  if (type === "REVOKED") {
    await d.subscription.update({ where: { id: known.id }, data: { state: "REVOKED", lastEventAt: now } });
    await d.entitlement.updateMany({ where: { subscriptionId: known.id, revokedAt: null }, data: { revokedAt: now, note: "Revoked" } });
    return { handled: type };
  }
  const r = await syncPurchase(d, sn.purchaseToken, undefined, now);
  if (type === "CANCELED" && r.subscription.expiryAt) {
    const until = fmtDate(r.subscription.expiryAt);
    await tellFamily(d, r.subscription.familyId, `cancel:${known.id}:${r.subscription.expiryAt.toISOString()}`, { en: "Family Care is ending", pcm: "Family Care go soon end" }, { en: `Family Care ends on ${until}. Anyone can take over.`, pcm: `Family Care go end on ${until}. Anybody fit take over.` });
  }
  if (type === "ON_HOLD") {
    await tellFamily(d, r.subscription.familyId, `hold:${known.id}:${now.toISOString().slice(0, 10)}`, { en: "Family Care is paused", pcm: "Family Care don pause" }, { en: "The payment for Family Care did not go through, so it is paused. The person who pays can fix it in Google Play, or anyone can take over.", pcm: "The payment for Family Care no go, so e don pause. The person wey dey pay fit fix am for Google Play, or anybody fit take over." });
  }
  return { handled: type };
}

/** Purchase tokens for a payer's subscriptions, for "Manage in Google Play". */
export async function tokenFor(d: Db, subscriptionId: string): Promise<string | null> {
  const s = await d.subscription.findFirst({ where: { id: subscriptionId } });
  return s ? decryptField(s.purchaseTokenEnc) : null;
}

// ---------------- Sponsor codes ----------------

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function newSponsorCode(): string {
  const raw = randomToken(16);
  let out = "";
  for (let i = 0; i < 10; i++) out += CODE_ALPHABET[raw.charCodeAt(i) % CODE_ALPHABET.length];
  return `${out.slice(0, 5)}-${out.slice(5)}`;
}
export const normalizeCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^(.{5})(.{5})$/, "$1-$2");

export async function createSponsorBatch(d: Db, b: { sponsorName: string; seats: number; endsAt: Date; createdBy: string }): Promise<{ batchId: string; codes: string[] }> {
  const batch = await d.sponsorBatch.create({ data: b });
  const codes: string[] = [];
  for (let i = 0; i < b.seats; i++) {
    const code = newSponsorCode();
    codes.push(code);
    await d.sponsorCode.create({ data: { batchId: batch.id, codeHash: sha256(code) } });
  }
  return { batchId: batch.id, codes };
}

export async function redeemSponsorCode(d: Db, familyId: string, rawCode: string, memberId: string, now = new Date()) {
  const code = normalizeCode(rawCode);
  const row = await d.sponsorCode.findUnique({ where: { codeHash: sha256(code) } });
  if (!row) throw new HttpError(404, "code_not_found", "That code is not right. Check it and try again.");
  if (row.redeemedFamilyId) throw new HttpError(409, "code_used", "That code was already used.");
  const batch = await d.sponsorBatch.findFirst({ where: { id: row.batchId } });
  if (!batch || batch.revokedAt || batch.endsAt.getTime() < now.getTime()) throw new HttpError(410, "code_expired", "That code has ended.");
  const used = await d.sponsorCode.count({ where: { batchId: batch.id, redeemedFamilyId: { not: null } } });
  if (used >= batch.seats) throw new HttpError(410, "code_expired", "All places for that code are taken.");
  await d.sponsorCode.update({ where: { id: row.id }, data: { redeemedFamilyId: familyId, redeemedAt: now } });
  await d.entitlement.create({ data: { familyId, entitlement: "family_care", source: "sponsor", endAt: batch.endsAt, payerMemberId: null, note: `Sponsored by ${batch.sponsorName}`.slice(0, 300) } });
  return { sponsorName: batch.sponsorName, until: batch.endsAt };
}
