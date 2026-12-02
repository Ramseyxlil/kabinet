// Health extras and billing on the real API: diary red flags only after sign-off, readings with
// reviewed thresholds, fasting preview, apply and automatic turn back, clinic view, insights,
// Play purchases (buy, renew, cancel, grace, on hold, refund, double payment, restore), sponsor codes.
import { beforeAll, describe, expect, it } from "vitest";
import { harness } from "./support/harness.js";
import { clearRuleGateCache } from "../src/services/ruleGate.js";
import { setPlayClient, type SubscriptionV2 } from "../src/lib/play.js";
import { handleRtdn, recentRtdn, recordRtdn, rtdnSummary } from "../src/services/billing.js";
import { revertEndedFasting } from "../src/routes/care.js";
import { getControls, saveControls } from "../src/lib/appControls.js";
import { createSponsorBatch } from "../src/services/billing.js";
import { setStt } from "../src/lib/speech.js";

const h = await harness();
type H = Record<string, string>;
const get = (url: string, headers: H = {}) => h.app.inject({ method: "GET", url, headers });
const post = (url: string, headers: H, payload: unknown = {}) => h.app.inject({ method: "POST", url, headers, payload: payload as never });

async function signOff(...ids: string[]) {
  for (const ruleId of ids) await h.db.ruleSignoff.create({ data: { ruleId, version: "2", status: "approved", signedBy: "pharmacist@example.com", signedAt: new Date() } });
  clearRuleGateCache();
}
async function setFlag(name: string, patch: Record<string, unknown>) {
  const c = await getControls(h.db as never, 0);
  await saveControls(h.db as never, { ...c, features: { ...c.features, [name]: { ...(c.features as Record<string, object>)[name], ...patch } } } as never);
}

let auth: H;
let personId: string;
let packId: string;

beforeAll(async () => {
  auth = await h.signedIn("care@example.com");
  await post("/api/consent", auth, { granted: true });
  personId = (await post("/api/persons", auth, { displayName: "Mama", health: { ageBand: "65+" } })).json().person.id;
  const snapId = await h.confirmedSnap("green-front.png", auth);
  packId = (await post("/api/packs", auth, { snapId, personId, schedule: { times: ["08:00", "20:00"] } })).json().pack.id;
});

describe("side effect diary", () => {
  it("saves a note encrypted; before sign-off the side-effect rules stay silent, but emergency words always show the fixed card", async () => {
    const mild = await post(`/api/persons/${personId}/diary`, auth, { text: "A small rash on my arm", packId });
    expect(mild.json().redFlag).toBeNull();
    const r = await post(`/api/persons/${personId}/diary`, auth, { text: "My lips swollen and I can't breathe well", packId });
    expect(r.statusCode, r.body).toBe(200);
    // Safety principle 8: emergency words anywhere give the fixed card; the pending rules record nothing.
    expect(r.json().entry.redFlags).toEqual([]);
    expect(r.json().redFlag.text.en).toBe("Go to a clinic or pharmacist now.");
    const row = (await h.db.diaryEntry.findMany({})).at(-1)!;
    expect(row.textEnc).not.toContain("lips");
  });
  it("after sign-off, red flag words give the red card text, never a diagnosis", async () => {
    await signOff("RF_FACE_SWELLING", "RF_BREATHING");
    const r = await post(`/api/persons/${personId}/diary`, auth, { text: "My lips swollen and I can't breathe well", packId });
    expect(r.json().entry.redFlags).toEqual(["RF_FACE_SWELLING", "RF_BREATHING"]);
    expect(r.json().redFlag.text.en).toBe("Go to a clinic or pharmacist now.");
    const calm = await post(`/api/persons/${personId}/diary`, auth, { text: "Slight headache today" });
    expect(calm.json().redFlag).toBeNull();
  });
  it("lists and deletes entries", async () => {
    const list = (await get(`/api/persons/${personId}/diary`, auth)).json().entries;
    expect(list.length).toBe(4);
    expect((await h.app.inject({ method: "DELETE", url: `/api/diary/${list[0].id}`, headers: auth })).statusCode).toBe(200);
    expect((await get(`/api/persons/${personId}/diary`, auth)).json().entries.length).toBe(3);
  });
  it("voice notes are transcribed and voice commands map to fixed intents", async () => {
    setStt({ transcribe: async () => "What do I take now" });
    const boundary = "----v";
    const payload = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="a.wav"\r\nContent-Type: audio/wav\r\n\r\n`), Buffer.alloc(1000), Buffer.from(`\r\n--${boundary}--\r\n`)]);
    const r = await h.app.inject({ method: "POST", url: "/api/voice/transcribe", headers: { ...auth, "content-type": `multipart/form-data; boundary=${boundary}` }, payload });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toEqual({ text: "What do I take now", intent: "what_now" });
  });
});

describe("BP and sugar", () => {
  it("rejects impossible numbers", async () => {
    const r = await post(`/api/persons/${personId}/readings`, auth, { kind: "bp", systolic: 80, diastolic: 120, at: new Date().toISOString() });
    expect(r.statusCode).toBe(422);
  });
  it("only flags past a signed-off threshold, with the fixed text", async () => {
    const at = new Date().toISOString();
    expect((await post(`/api/persons/${personId}/readings`, auth, { kind: "bp", systolic: 185, diastolic: 100, at })).json().alert).toBeNull();
    await signOff("READING_BP", "READING_SUGAR");
    const high = await post(`/api/persons/${personId}/readings`, auth, { kind: "bp", systolic: 185, diastolic: 100, at });
    expect(high.json().reading.flag).toBe("BP_HIGH");
    expect(high.json().alert.text.en).toBe("Go to a clinic today.");
    const sugar = await post(`/api/persons/${personId}/readings`, auth, { kind: "sugar", mgdl: 60, at });
    expect(sugar.json().reading).toMatchObject({ flag: "SUGAR_LOW", values: { mmol: 3.3 } });
    const ok = await post(`/api/persons/${personId}/readings`, auth, { kind: "bp", systolic: 125, diastolic: 80, at });
    expect(ok.json().alert).toBeNull();
    expect((await get(`/api/persons/${personId}/readings`, auth)).json().readings.length).toBe(4);
  });
});

describe("fasting mode", () => {
  it("is off by default", async () => {
    expect((await post(`/api/persons/${personId}/fasting/preview`, auth, { startDate: "2026-11-22", endDate: "2026-11-30", windowStart: "19:00", windowEnd: "04:30" })).statusCode).toBe(503);
  });
  it("keeps times when the leaflet does not allow moving, and turns back at the end", async () => {
    await setFlag("fasting_mode", { on: true });
    const p = await post(`/api/persons/${personId}/fasting/preview`, auth, { startDate: "2026-11-22", endDate: "2026-11-30", windowStart: "19:00", windowEnd: "04:30" });
    expect(p.statusCode, p.body).toBe(200);
    expect(p.json().items[0]).toMatchObject({ before: ["08:00", "20:00"], after: ["08:00", "20:00"], action: "keep" });
    expect(p.json().items[0].note.en).toBe("Ask your pharmacist before changing these times.");
    const on = await post(`/api/persons/${personId}/fasting`, auth, { startDate: "2026-11-01", endDate: "2026-11-02", windowStart: "19:00", windowEnd: "04:30" });
    expect(on.statusCode, on.body).toBe(200);
    expect(await revertEndedFasting(h.db as never, new Date())).toBe(1);
    expect((await get(`/api/persons/${personId}/fasting`, auth)).json().plan).toBeNull();
  });
});

describe("doctor visit card and clinic view", () => {
  it("builds the card with the not-a-medical-record header", async () => {
    const r = await get(`/api/persons/${personId}/doctor-card`, auth);
    expect(r.statusCode, r.body).toBe(200);
    const card = r.json().card;
    expect(card.header.en).toContain("not a medical record");
    expect(card.medicines).toHaveLength(1);
    expect(card.readings.length).toBe(4);
  });
  it("clinic QR is off by default, then works for 24 hours and stops when revoked", async () => {
    expect((await post(`/api/persons/${personId}/clinic-share`, auth)).statusCode).toBe(503);
    await setFlag("clinic_qr", { on: true });
    const s = await post(`/api/persons/${personId}/clinic-share`, auth);
    expect(s.statusCode, s.body).toBe(200);
    const token = s.json().share.url.split("#")[1];
    const view = await get(`/api/clinic/${token}`);
    expect(view.statusCode, view.body).toBe(200);
    expect(view.json().card.name).toBe("Mama");
    expect(new Date(view.json().expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(86_400_000);
    await h.app.inject({ method: "DELETE", url: `/api/clinic-share/${s.json().share.id}`, headers: auth });
    expect((await get(`/api/clinic/${token}`)).statusCode).toBe(404);
  });
});

describe("insights", () => {
  it("refill appears once a pack size is set; clash notes come from the rules", async () => {
    await h.app.inject({ method: "PATCH", url: `/api/packs/${packId}`, headers: auth, payload: { packSize: 6, unitsPerDose: 1 } });
    const r = await get("/api/insights", auth);
    expect(r.statusCode, r.body).toBe(200);
    const p = r.json().packs.find((x: { packId: string }) => x.packId === packId);
    expect(p.refill).toMatchObject({ unitsLeft: 6, daysLeft: 3, remind: true });
    expect(r.json().sweep).toHaveProperty("expired");
  });
  it("refill list has names and pack sizes, no dose advice", async () => {
    const r = await get("/api/refill-list", auth);
    expect(r.json().text).toMatch(/^Refill list\n- .+pack of 6/);
    expect(r.json().text).not.toMatch(/twice|daily|btakeb|times a day|every d/i);
  });
  it("the weekly digest counts doses from code", async () => {
    const r = await get("/api/digest", auth);
    expect(r.json().people[0]).toMatchObject({ name: "Mama", taken: 0 });
    expect(r.json().people[0].text.en).toMatch(/^This week for Mama: 0 doses taken, \d+ missed\./);
  });
});

describe("billing", () => {
  let familyId: string;
  let payer2: H;
  const subs = new Map<string, SubscriptionV2>();
  const refunded: string[] = [];
  const acked: string[] = [];
  const live = (family: string, state = "SUBSCRIPTION_STATE_ACTIVE", days = 30, autoRenew = true, linked?: string): SubscriptionV2 => ({
    subscriptionState: state,
    externalAccountIdentifiers: { obfuscatedExternalAccountId: family },
    acknowledgementState: "ACKNOWLEDGEMENT_STATE_PENDING",
    regionCode: "NG",
    ...(linked ? { linkedPurchaseToken: linked } : {}),
    lineItems: [{ productId: "family_care", expiryTime: new Date(Date.now() + days * 86_400_000).toISOString(), autoRenewingPlan: { autoRenewEnabled: autoRenew }, offerDetails: { basePlanId: "monthly" } }],
  });

  beforeAll(async () => {
    setPlayClient({
      getSubscription: async (t) => {
        const s = subs.get(t);
        if (!s) throw new Error("play HTTP 404");
        return s;
      },
      acknowledge: async (_p, t) => void acked.push(t),
      revokeAndRefund: async (t) => void refunded.push(t),
      listSubscriptions: async () => ({ status: 200, products: ["family_care"] }),
      getPrices: async () => [],
      setPrice: async (_p, basePlanId, regionCode, amount, currencyCode) => ({ before: null, after: { basePlanId, regionCode, currencyCode, amount } }),
    });
    familyId = (await post("/api/families", auth, { name: "Care family", displayName: "Ada" })).json().family.id;
    payer2 = await h.signedIn("payer2@example.com");
    const t = (await post(`/api/families/${familyId}/invites`, auth, { role: "member" })).json().invite.token;
    await post(`/api/invites/${t}/accept`, payer2, { displayName: "Bola" });
  });

  it("with the paywall off everyone is covered and Subscribe is hidden", async () => {
    const r = await get(`/api/billing/plans?familyId=${familyId}`, auth);
    expect(r.json()).toMatchObject({ paywall: false, productId: "family_care", canSubscribe: false, coverage: { covered: true, source: "launch_free" } });
    expect((await post("/api/billing/purchases", auth, { familyId, purchaseToken: "tok-aaaaaaaaaaaa" })).statusCode).toBe(503);
  });

  it("early families keep Family Care forever by default when the paywall turns on", async () => {
    await setFlag("paywall_family_care", { on: true });
    const r = await get(`/api/billing/plans?familyId=${familyId}`, auth);
    expect(r.json().coverage).toMatchObject({ covered: true, source: "launch_free", paywall: true });
  });

  it("the early families grace rule ends launch_free after N days", async () => {
    const { applyEarlyFamiliesRule } = await import("../src/services/entitlements.js");
    const c = await getControls(h.db as never, 0);
    await saveControls(h.db as never, { ...c, billing: { ...c.billing, earlyFamilies: { mode: "grace", graceDays: 0 } } });
    expect((await applyEarlyFamiliesRule(h.db as never, new Date(Date.now() - 1000))).changed).toBeGreaterThan(0);
    const r = await get(`/api/billing/plans?familyId=${familyId}`, auth);
    expect(r.json()).toMatchObject({ canSubscribe: true, coverage: { covered: false } });
  });

  it("a purchase is verified with Play, acknowledged and covers the whole family", async () => {
    subs.set("tok-first-000000", live(familyId));
    const r = await post("/api/billing/purchases", auth, { familyId, purchaseToken: "tok-first-000000" });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ entitled: true, duplicate: false, state: "ACTIVE", coverage: { covered: true, source: "play_subscription", payerName: "Ada", autoRenewing: true } });
    expect(acked).toContain("tok-first-000000");
    const other = await get(`/api/billing/plans?familyId=${familyId}`, payer2);
    expect(other.json().coverage).toMatchObject({ covered: true, payerName: "Ada" });
    expect(JSON.stringify(other.json())).not.toMatch(/@|tok-first/);
  });

  it("a purchase for another family is refused", async () => {
    subs.set("tok-wrongfamily0", live("00000000-0000-0000-0000-000000000000"));
    expect((await post("/api/billing/purchases", auth, { familyId, purchaseToken: "tok-wrongfamily0" })).statusCode).toBe(422);
  });

  it("a second payer at the same time is refunded and revoked; the first is kept", async () => {
    subs.set("tok-second-00000", live(familyId));
    const r = await post("/api/billing/purchases", payer2, { familyId, purchaseToken: "tok-second-00000" });
    expect(r.json()).toMatchObject({ duplicate: true, entitled: false });
    expect(refunded).toEqual(["tok-second-00000"]);
    expect((await get(`/api/billing/plans?familyId=${familyId}`, auth)).json().coverage.payerName).toBe("Ada");
    const notes = await h.db.notification.findMany({ where: { type: "family_billing" } });
    expect(notes.length).toBe(2);
  });

  it("renewal extends, cancel keeps access to the end and tells everyone anyone can take over", async () => {
    subs.set("tok-first-000000", live(familyId, "SUBSCRIPTION_STATE_ACTIVE", 60));
    await handleRtdn(h.db as never, { subscriptionNotification: { notificationType: 2, purchaseToken: "tok-first-000000" } });
    let cov = (await get(`/api/billing/plans?familyId=${familyId}`, auth)).json().coverage;
    expect(new Date(cov.until).getTime()).toBeGreaterThan(Date.now() + 50 * 86_400_000);
    subs.set("tok-first-000000", live(familyId, "SUBSCRIPTION_STATE_CANCELED", 60, false));
    await handleRtdn(h.db as never, { subscriptionNotification: { notificationType: 3, purchaseToken: "tok-first-000000" } });
    const plans = (await get(`/api/billing/plans?familyId=${familyId}`, payer2)).json();
    expect(plans.coverage).toMatchObject({ covered: true, endingNotice: true, autoRenewing: false });
    expect(plans.canSubscribe).toBe(true);
    const n = await h.db.notification.findMany({ where: { titleEn: "Family Care is ending" } });
    expect(n[0]!.bodyEn).toMatch(/^Family Care ends on .+\. Anyone can take over\.$/);
  });

  it("grace period keeps access; on hold ends it; recovery brings it back", async () => {
    subs.set("tok-first-000000", live(familyId, "SUBSCRIPTION_STATE_IN_GRACE_PERIOD", 3));
    await handleRtdn(h.db as never, { subscriptionNotification: { notificationType: 6, purchaseToken: "tok-first-000000" } });
    expect((await get(`/api/billing/plans?familyId=${familyId}`, auth)).json().coverage.covered).toBe(true);
    subs.set("tok-first-000000", live(familyId, "SUBSCRIPTION_STATE_ON_HOLD", -1));
    await handleRtdn(h.db as never, { subscriptionNotification: { notificationType: 5, purchaseToken: "tok-first-000000" } });
    expect((await get(`/api/billing/plans?familyId=${familyId}`, auth)).json().coverage.covered).toBe(false);
    subs.set("tok-first-000000", live(familyId, "SUBSCRIPTION_STATE_ACTIVE", 30));
    await handleRtdn(h.db as never, { subscriptionNotification: { notificationType: 1, purchaseToken: "tok-first-000000" } });
    expect((await get(`/api/billing/plans?familyId=${familyId}`, auth)).json().coverage.covered).toBe(true);
  });

  it("the payer leaving keeps the family covered until the period ends", async () => {
    const fam = (await get(`/api/families/${familyId}`, auth)).json().family;
    await post(`/api/families/${familyId}/people/${fam.myId}/leave`, auth);
    expect((await get(`/api/billing/plans?familyId=${familyId}`, payer2)).json().coverage.covered).toBe(true);
  });

  it("a refund revokes access", async () => {
    await handleRtdn(h.db as never, { voidedPurchaseNotification: { purchaseToken: "tok-first-000000", refundType: 1 } });
    expect((await get(`/api/billing/plans?familyId=${familyId}`, payer2)).json().coverage.covered).toBe(false);
  });

  it("another member takes over with a new purchase, and restore re-reads tokens", async () => {
    subs.set("tok-takeover-000", live(familyId));
    const r = await post("/api/billing/purchases", payer2, { familyId, purchaseToken: "tok-takeover-000" });
    expect(r.json()).toMatchObject({ entitled: true, coverage: { payerName: "Bola" } });
    const restore = await post("/api/billing/restore", payer2, { familyId, purchaseTokens: ["tok-takeover-000", "tok-unknown-0000"] });
    expect(restore.json().results).toEqual([{ state: "ACTIVE", entitled: true }, { error: "verify_failed" }]);
  });

  it("a sponsor code covers a family once, and is refused after", async () => {
    const other = await h.signedIn("sponsored@example.com");
    const fam = (await post("/api/families", other, { name: "Sponsored", displayName: "Uche" })).json().family.id;
    const { codes } = await createSponsorBatch(h.db as never, { sponsorName: "Lagos Clinic", seats: 1, endsAt: new Date(Date.now() + 90 * 86_400_000), createdBy: "owner@example.com" });
    const r = await post("/api/billing/sponsor", other, { familyId: fam, code: codes[0]!.toLowerCase() });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ sponsorName: "Lagos Clinic", coverage: { covered: true, source: "sponsor" } });
    expect((await post("/api/billing/sponsor", other, { familyId: fam, code: codes[0] })).statusCode).toBe(409);
    expect((await post("/api/billing/sponsor", other, { familyId: fam, code: "AAAAA-BBBBB" })).statusCode).toBe(404);
  });

  it("RTDN test messages and unknown tokens are ignored safely", async () => {
    expect(await handleRtdn(h.db as never, { testNotification: { version: "1.0" } })).toEqual({ handled: "test" });
    expect(await handleRtdn(h.db as never, { subscriptionNotification: { notificationType: 2, purchaseToken: "nobody" } })).toEqual({ handled: "unknown_token" });
  });

  it("every handled RTDN is recorded without the purchase token", async () => {
    const test = rtdnSummary({ testNotification: { version: "1.0" } }, "test", "msg-1");
    expect(test).toEqual({ msg: "rtdn", handled: "test", kind: "test", messageId: "msg-1" });
    const n = { subscriptionNotification: { notificationType: 2, purchaseToken: "tok-secret-123456" } };
    const sub = rtdnSummary(n, (await handleRtdn(h.db as never, n)).handled, "msg-2");
    await recordRtdn(h.db as never, test);
    await recordRtdn(h.db as never, sub);
    const recent = await recentRtdn(h.db as never);
    expect(recent).toHaveLength(2);
    expect(recent.find((r) => r.messageId === "msg-2")).toMatchObject({ handled: "unknown_token", kind: "subscription", type: "RENEWED" });
    expect(recent.find((r) => r.messageId === "msg-1")).toMatchObject({ handled: "test", kind: "test" });
    expect(JSON.stringify(recent)).not.toContain("tok-secret");
  });
});
