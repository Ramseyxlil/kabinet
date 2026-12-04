import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { setSecretOverride } from "../src/lib/azure.js";
import { setDb } from "../src/lib/db.js";
import { MemoryMailer, setMailer } from "../src/lib/mailer.js";
import { approveAlert, BATCH_MUST_CHECK, requireBatchCheck, retractAlert, triageAlert } from "../src/lib/alertActions.js";
import { readToken, requestApproval, signToken, sourceSentence } from "../src/lib/approvals.js";
import { decide } from "../src/lib/approvalEffects.js";
import { inQuietHours, nextAllowed, notifyHousehold, sendDeferredPush, setPushSender } from "../src/lib/notify.js";
import { encryptField } from "../src/lib/crypto.js";
import { setAdminVerifier } from "../src/auth.js";
import { setIdTokenCheck } from "../src/routes/controls.js";
import { setFunctionsCaller } from "../src/lib/functionsClient.js";
import { LocalSigner, setSigner } from "../src/lib/jwt.js";
import { fakeDb } from "./fakeDb.js";

let d: ReturnType<typeof fakeDb>;
let mailer: MemoryMailer;
const pushes: { ids: string[]; title: string }[] = [];

beforeAll(() => {
  for (const [k, v] of Object.entries({
    "field-encryption-key": Buffer.alloc(32, 9).toString("base64"),
    "approval-signing-key": "test-approval-key",
    "otp-pepper": "p",
    "refresh-pepper": "r",
    "admin-emails": "owner@example.org",
    "admin-oids": "oid-owner",
    "config-snaps-per-day": "20",
    "config-daily-token-ceiling": "1000000",
    "reviewer-email": "x",
    "reviewer-phone": "+2340000000000",
    "reviewer-otp-code": "111111",
  })) setSecretOverride(k, v);
  setSigner(new LocalSigner());
  setFunctionsCaller(async () => undefined);
  setPushSender({ enabled: async () => true, send: async (ids, m) => (pushes.push({ ids, title: m.title }), { id: `push-${pushes.length}` }) });
});

beforeEach(() => {
  d = fakeDb();
  setDb(d);
  mailer = new MemoryMailer();
  setMailer(mailer);
  pushes.length = 0;
});

async function household(opts: { lang?: string } = {}) {
  const hh = await d.household.create({ data: {} });
  const m = await d.member.create({ data: { householdId: hh.id, identityHash: `h-${hh.id}`, identityEnc: await encryptField("parent@example.org"), channel: "email", lang: opts.lang ?? "en" } });
  await d.pushDevice.create({ data: { memberId: m.id, householdId: hh.id, platform: "android", tokenHash: `t-${m.id}`, installationId: `inst-${m.id}` } });
  return { hh, m };
}

const greenReasons = [{ code: "REGISTERED", severity: "green", text: { en: "Registered with NAFDAC.", pcm: "E dey registered." } }];

describe("alert triage rules (code decides)", () => {
  const base = {
    sourceUrl: "https://nafdac.gov.ng/public-alert-no-042-2026/",
    title: "Public Alert No. 042/2026: falsified Artemether/Lumefantrine",
    bodyText: "Verification confirmed that the NAFDAC Registration Number 02-3457 displayed on the product is fake. Batch Number BP5203.",
    alertType: "counterfeit",
    isMedicine: true,
    concernsNigeria: true,
    nrns: ["02-3457"],
    modelConfidence: 0.95,
    products: [{ name: "Artemether/Lumefantrine", batches: ["BP5203"] }],
  };
  it("auto-approves when every rule holds (NRN named as fake in the text)", () => {
    expect(triageAlert(base, () => false).decision).toBe("auto_approve");
  });
  it("auto-approves a recall whose NRN is in the Greenbook", () => {
    expect(triageAlert({ ...base, alertType: "recall", title: "Recall of Coartem", bodyText: "Recall of product NAFDAC Reg. No. A4-1234, batch X1.", nrns: ["A4-1234"], products: [{ name: "Coartem", batches: ["X1"] }] }, (n) => n === "A4-1234").decision).toBe("auto_approve");
  });
  it("needs approval when the NRN is not in the text exactly", () => {
    const r = triageAlert({ ...base, nrns: ["02-9999"] }, () => false);
    expect(r.decision).toBe("needs_approval");
    expect(r.unclear).toEqual([{ field: "NAFDAC number", value: "02-9999", why: "Not written exactly on NAFDAC's page" }]);
  });
  it("publishes notices as amber only, and needs approval for a non-official source, or a field not on the page; the model's own confidence does not decide", () => {
    expect(triageAlert({ ...base, modelConfidence: 0.1 }, () => true).decision).toBe("auto_approve");
    // A notice that is not a recall or counterfeit alert is published as a notice (amber only).
    const notice = triageAlert({ ...base, alertType: "other", title: "Public Alert No. 042/2026: notice on Artemether/Lumefantrine" }, () => true);
    expect(notice.decision).toBe("auto_approve");
    expect(notice.type).toBe("other");
    expect(notice.reasons[0]).toMatch(/only ever gives amber/);
    // When the reader says "other" but NAFDAC's own title names the type, the title decides.
    expect(triageAlert({ ...base, alertType: "other" }, () => true).decision).toBe("auto_approve");
    expect(triageAlert({ ...base, sourceUrl: "https://example.org/x" }, () => true).decision).toBe("needs_approval");
    expect(triageAlert({ ...base, products: [{ name: "Coartem", batches: ["BP5203"] }] }, () => true).unclear?.[0]).toMatchObject({ field: "Product name", value: "Coartem" });
    expect(triageAlert({ ...base, products: [{ name: "Artemether/Lumefantrine", batches: ["ZZ9"] }] }, () => true).unclear?.[0]).toMatchObject({ field: "Batch", value: "ZZ9" });
  });
  it("allows a falsified or unregistered product with no NAFDAC number, and a batch-only recall of a Greenbook product", () => {
    expect(triageAlert({ ...base, nrns: [] }, () => false).decision).toBe("auto_approve");
    const recall = { ...base, alertType: "recall", title: "Recall of Regpara Tablets", bodyText: "Recall of batches DES169675 and DHS171505 of Regpara Tablets 25mg.", nrns: [], products: [{ name: "Regpara Tablets", batches: ["DES169675", "DHS171505"] }] };
    expect(triageAlert(recall, () => false, () => true).decision).toBe("auto_approve");
    // Batch-only alerts are allowed even when the name is not in the Greenbook: they match a pack only on the exact batch.
    expect(triageAlert(recall, () => false, () => false).decision).toBe("auto_approve");
    // No number, no batch, not marked unregistered or falsified, name not in the Greenbook: the owner decides.
    expect(triageAlert({ ...recall, bodyText: "Withdrawal of Regpara Tablets.", products: [{ name: "Regpara Tablets", batches: [] }] }, () => false, () => false).decision).toBe("needs_approval");
  });
  it("needs approval when the NRN is neither in the Greenbook nor called falsified", () => {
    expect(triageAlert({ ...base, bodyText: "Recall of NAFDAC Reg. No. 02-3457 for labelling.", alertType: "recall" }, () => false).decision).toBe("needs_approval");
  });
  it("auto-skips non-medicines and foreign-only items", () => {
    expect(triageAlert({ ...base, isMedicine: false }, () => true).decision).toBe("auto_skip");
    expect(triageAlert({ ...base, concernsNigeria: false }, () => true).decision).toBe("auto_skip");
  });
  it("finds the exact source sentence for a field", () => {
    expect(sourceSentence(base.bodyText, "02-3457")).toContain("Registration Number 02-3457 displayed");
    expect(sourceSentence(base.bodyText, "BP5203")).toBe("Batch Number BP5203.");
    expect(sourceSentence(base.bodyText, "ZZ-0000")).toBeNull();
  });
});

describe("approve and retract an alert", () => {
  it("turns a green pack red, notifies at once, and retraction restores exactly the green verdict and reasons", async () => {
    const { hh } = await household();
    const pack = await d.pack.create({ data: { householdId: hh.id, name: "Artemether 80/480", ingredients: "[]", nrn: "02-3457", batch: "BP5203", verdict: "green", verdictReasons: JSON.stringify(greenReasons) } });
    const alert = await d.alert.create({ data: { sourceUrl: "https://nafdac.gov.ng/a", title: "Public Alert 042", publishedAt: new Date(), bodyText: "x", nrns: JSON.stringify(["02-3457"]), batches: JSON.stringify(["BP5203"]) } });

    const r = await approveAlert(d as never, String(alert.id), "tester");
    expect(r.newMatches).toBe(1);
    expect(r.notified).toBe(1);
    const red = await d.pack.findUnique({ where: { id: pack.id } });
    expect(red!.verdict).toBe("red");
    expect(pushes).toHaveLength(1);
    expect(mailer.sent[0]!.to).toBe("parent@example.org");
    const sends = await d.notificationSend.findMany({});
    expect(sends.map((x) => x.channel).sort()).toEqual(["email", "inapp", "push"]);

    await retractAlert(d as never, String(alert.id), "owner", "NAFDAC withdrew it");
    const back = await d.pack.findUnique({ where: { id: pack.id } });
    expect(back!.verdict).toBe("green");
    expect(JSON.parse(String(back!.verdictReasons))).toEqual(greenReasons);
    const inbox = await d.notification.findMany({ where: { householdId: hh.id } });
    expect(inbox.map((n) => n.type).sort()).toEqual(["alert_match", "alert_retracted"]);
  });

  it("an amber pack goes back to amber, and a second alert added later keeps the pack red", async () => {
    const { hh } = await household();
    const amberReasons = [{ code: "NOT_IN_GREENBOOK", severity: "amber", text: { en: "a", pcm: "a" } }];
    const pack = await d.pack.create({ data: { householdId: hh.id, name: "P", ingredients: "[]", nrn: "A4-1234", verdict: "amber", verdictReasons: JSON.stringify(amberReasons) } });
    const a1 = await d.alert.create({ data: { sourceUrl: "https://nafdac.gov.ng/1", title: "A1", publishedAt: new Date(), bodyText: "x", nrns: '["A4-1234"]' } });
    const a2 = await d.alert.create({ data: { sourceUrl: "https://nafdac.gov.ng/2", title: "A2", publishedAt: new Date(), bodyText: "x", nrns: '["A4-1234"]' } });
    await approveAlert(d as never, String(a1.id), "t");
    await approveAlert(d as never, String(a2.id), "t");
    await retractAlert(d as never, String(a1.id), "t", "wrong");
    expect(String((await d.pack.findUnique({ where: { id: pack.id } }))!.verdict)).toBe("red");
    await retractAlert(d as never, String(a2.id), "t", "wrong");
    const p = await d.pack.findUnique({ where: { id: pack.id } });
    expect(p!.verdict).toBe("amber");
    expect(JSON.parse(String(p!.verdictReasons))).toEqual(amberReasons);
  });

  it("an alert about every medicine with an ingredient (Levamisole) matches by ingredient: amber, NAFDAC's words, the pharmacist, never 'fake'", async () => {
    const { hh } = await household();
    const lev = await d.pack.create({ data: { householdId: hh.id, name: "Ketrax 40 mg", ingredients: '["Levamisole hydrochloride"]', nrn: "04-1111", verdict: "green", verdictReasons: JSON.stringify(greenReasons) } });
    const other = await d.pack.create({ data: { householdId: hh.id, name: "Zentel", ingredients: '["Albendazole"]', nrn: "04-2222", verdict: "green", verdictReasons: JSON.stringify(greenReasons) } });
    const body =
      "NAFDAC received a notification that the Italian Medicines Agency endorsed a recommendation to withdraw medicines containing levamisole from the EU market. " +
      "Importers, distributors, retailers, healthcare professionals, and consumers should be cautious and vigilant throughout the supply chain to prevent the purchase or use of medicines containing Levamisole. " +
      "Consumers who have purchased or recently taken medicines containing Levamisole and are experiencing any of the following symptoms: muscle weakness, difficulty speaking, confusion, or challenges with coordination and movement should stop using the product immediately and consult a qualified healthcare professional.";
    const alert = await d.alert.create({ data: { sourceUrl: "https://nafdac.gov.ng/lev", title: "Public Alert No. 030/2026", alertType: "recall", publishedAt: new Date(), bodyText: body, products: JSON.stringify([{ name: "Levamisole-containing medicines", nrn: null, batches: [] }]) } });

    const r = await approveAlert(d as never, String(alert.id), "owner");
    expect(r.newMatches).toBe(1);
    const p = await d.pack.findUnique({ where: { id: lev.id } });
    expect(p!.verdict).toBe("amber");
    const reason = JSON.parse(String(p!.verdictReasons))[0];
    expect(reason.code).toBe("NAFDAC_INGREDIENT_ALERT");
    expect(reason.severity).toBe("amber");
    expect(reason.text.en).toContain("This medicine contains Levamisole.");
    expect(reason.text.en).toContain('NAFDAC says: "Consumers who have purchased or recently taken medicines containing Levamisole');
    expect(reason.text.en).toContain("Talk to your pharmacist before you take it.");
    expect(reason.text.en).not.toMatch(/fake|falsified|counterfeit/i);
    expect(reason.text.pcm).not.toMatch(/fake/i);
    expect(String((await d.pack.findUnique({ where: { id: other.id } }))!.verdict)).toBe("green");
    const n = (await d.notification.findMany({ where: { householdId: hh.id } }))[0]!;
    expect(JSON.stringify(n)).toContain("contains it. Talk to your pharmacist");
    expect(JSON.stringify(n)).not.toMatch(/fake|falsified|Stop using/i);

    await retractAlert(d as never, String(alert.id), "owner", "test");
    const back = await d.pack.findUnique({ where: { id: lev.id } });
    expect(back!.verdict).toBe("green");
    expect(JSON.parse(String(back!.verdictReasons))).toEqual(greenReasons);
  });

  it("a batch that could match a recall is always checked by the person, however sure the reading", async () => {
    await d.alert.create({ data: { sourceUrl: "https://nafdac.gov.ng/b", title: "Recall of Nectadine batch NC25551", status: "approved", publishedAt: new Date(), bodyText: "x", nrns: '["A4-7933"]', batches: '["NC25551"]' } });
    await d.alert.create({ data: { sourceUrl: "https://nafdac.gov.ng/b2", title: "Falsified Fakeol", status: "approved", publishedAt: new Date(), bodyText: "x", nrns: "[]", batches: '["FK1"]', products: '[{"name":"Fakeol Syrup"}]' } });
    const read = (nrn: string | null, batch: string | null, name: string) => ({ nrn: { value: nrn, confidence: 0.99 }, batch: { value: batch, confidence: 0.97 }, name: { value: name, confidence: 0.99 } });
    const misread = read("A4-7933", "NC2555", "Nectadine Tablets");
    expect(await requireBatchCheck(d as never, misread)).toBe(true);
    expect(misread.batch.confidence).toBe(BATCH_MUST_CHECK);
    const byName = read(null, "FK2", "Fakeol Syrup 100ml");
    expect(await requireBatchCheck(d as never, byName)).toBe(true);
    // No alert lists batches for this product: the batch cannot change the verdict, the reading stands.
    const other = read("A4-8550", "ZN25118", "Zonagin 500 mg Tablets");
    expect(await requireBatchCheck(d as never, other)).toBe(false);
    expect(other.batch.confidence).toBe(0.97);
  });

  it("reads the ingredient from the usual NAFDAC wordings, and only as a whole word", async () => {
    const { ingredientOf, hasIngredient } = await import("../src/lib/match.js");
    expect(ingredientOf("Levamisole-containing medicines")).toBe("levamisole");
    expect(ingredientOf("Medicines containing Pholcodine")).toBe("pholcodine");
    expect(ingredientOf("All products containing codeine")).toBe("codeine");
    expect(ingredientOf("Ketrax 40 mg tablets")).toBeNull();
    expect(hasIngredient(["Levamisole HCl"], "levamisole")).toBe(true);
    expect(hasIngredient(["Dexlevamisolex"], "levamisole")).toBe(false);
    expect(hasIngredient([], "levamisole")).toBe(false);
  });
});

describe("approvals by email", () => {
  const ask = {
    kind: "alert_approve" as const,
    title: "Approve NAFDAC alert?",
    summary: "Needs a decision.",
    evidence: [
      { label: "NAFDAC number", value: "02-3457", source: "Registration Number 02-3457 displayed on the product is fake.", uncertain: null },
      { label: "Batch", value: "BP5203", source: null, uncertain: "This batch does not appear word for word in the notice." },
    ],
    editPath: "/admin/#alerts?edit=a1",
    onApprove: "Approve and notify.",
    onReject: "Notify nobody.",
    safeDefault: "reject" as const,
    refType: "alert",
    refId: "a1",
    dedupeKey: "alert_approve:a1",
  };

  it("emails nobody by default: agents clear the queues and the owner reads the Monday report", async () => {
    await requestApproval(d as never, ask);
    expect(mailer.sent).toHaveLength(0);
  });

  it("when asked to (urgent), sends exactly one email per decision, with sources, highlights and Approve, Reject and Edit", async () => {
    await requestApproval(d as never, { ...ask, urgent: true });
    await requestApproval(d as never, { ...ask, urgent: true });
    expect(mailer.sent).toHaveLength(1);
    const m = mailer.sent[0]!;
    expect(m.to).toBe("abdulrafiu@izusoft.tech");
    expect(m.text).toContain('From the notice: "Registration Number 02-3457 displayed on the product is fake."');
    expect(m.text).toContain("[CHECK THIS: This batch does not appear word for word in the notice.]");
    expect(m.html).toContain(">Approve<");
    expect(m.html).toContain(">Reject<");
    expect(m.html).toContain(">Edit (optional)<");
    expect(m.text).toMatch(/\/approve\/[A-Za-z0-9_-]+\.[a-z0-9]+\.[A-Za-z0-9_-]+\?d=approve/);
    expect(m.text).toContain("you never need to type anything");
  });

  it("tokens are signed, single-use and expire", async () => {
    const { approval } = await requestApproval(d as never, { ...ask, urgent: true });
    const token = mailer.sent[0]!.text.match(/\/approve\/([^?\s]+)/)![1]!;
    expect((await readToken(d as never, token)).ok).toBe(true);
    expect((await readToken(d as never, token.slice(0, -2) + "xx")).ok).toBe(false);
    const expired = await signToken(approval.id, approval.tokenNonce, Date.now() - 1000);
    expect(await readToken(d as never, expired)).toMatchObject({ ok: false, reason: "expired" });
    await d.alert.create({ data: { id: "a1", sourceUrl: "https://nafdac.gov.ng/a1", title: "t", publishedAt: new Date(), bodyText: "x" } });
    expect((await decide(d as never, approval.id, "rejected", "owner")).applied).toBe(true);
    expect(await readToken(d as never, token)).toMatchObject({ ok: false, reason: "already_decided" });
    expect((await decide(d as never, approval.id, "approved", "owner")).applied).toBe(false);
    expect((await d.alert.findUnique({ where: { id: "a1" } }))!.status).toBe("rejected");
  });
});

describe("notification routing", () => {
  const msg = (householdId: string, priority: "critical" | "normal", key = "k1") => ({ householdId, type: "t", priority, title: { en: "Hello", pcm: "How far" }, body: { en: "Body", pcm: "Body" }, dedupeKey: key });
  const quiet = new Date("2026-11-21T22:30:00Z"); // 23:30 WAT
  const day = new Date("2026-11-21T10:00:00Z"); // 11:00 WAT

  it("knows quiet hours (21:00 to 07:00 WAT) and the next allowed time", () => {
    expect(inQuietHours(quiet)).toBe(true);
    expect(inQuietHours(day)).toBe(false);
    expect(nextAllowed(quiet).toISOString()).toBe("2026-11-22T06:00:00.000Z");
    expect(nextAllowed(new Date("2026-11-21T04:00:00Z")).toISOString()).toBe("2026-11-21T06:00:00.000Z");
  });

  it("critical goes everywhere at once, even in quiet hours; normal is push and in-app only", async () => {
    const { hh } = await household();
    await notifyHousehold(d as never, msg(hh.id, "critical"), quiet);
    expect(pushes).toHaveLength(1);
    expect(mailer.sent).toHaveLength(1);
    await notifyHousehold(d as never, msg(hh.id, "normal", "k2"), day);
    expect(pushes).toHaveLength(2);
    expect(mailer.sent).toHaveLength(1);
  });

  it("dedupes per household and key", async () => {
    const { hh } = await household();
    await notifyHousehold(d as never, msg(hh.id, "critical"), day);
    await notifyHousehold(d as never, msg(hh.id, "critical"), day);
    expect(pushes).toHaveLength(1);
  });

  it("a normal push held by quiet hours is actually sent later (07:00 WAT job)", async () => {
    const { hh } = await household();
    await notifyHousehold(d as never, msg(hh.id, "normal"), quiet);
    expect(pushes).toHaveLength(0);
    const held = await d.notificationSend.findMany({ where: { status: "deferred_quiet_hours" } });
    expect(held).toHaveLength(1);
    expect(await sendDeferredPush(d as never, held[0]!.id)).toBe(true);
    expect(pushes).toHaveLength(1);
    expect(await sendDeferredPush(d as never, held[0]!.id)).toBe(false);
    expect((await d.notificationSend.findUnique({ where: { id: held[0]!.id } }))!.status).toBe("sent");
  });

  it("falls back to email when push fails for a critical message, even if email is switched off", async () => {
    const { hh, m } = await household();
    await d.member.update({ where: { id: m.id }, data: { notifyPrefs: JSON.stringify({ push: true, sms: false, email: false }) } });
    setPushSender({ enabled: async () => true, send: async () => Promise.reject(new Error("fcm down")) });
    await notifyHousehold(d as never, msg(hh.id, "critical"), day);
    expect(mailer.sent).toHaveLength(1);
    setPushSender({ enabled: async () => true, send: async (ids, m2) => (pushes.push({ ids, title: m2.title }), { id: "p" }) });
  });

  it("test pushes never use up a household's daily room for real alerts, and are never limited", async () => {
    const { hh } = await household();
    for (let i = 0; i < 25; i++) await notifyHousehold(d as never, { ...msg(hh.id, "critical", `test-${i}`), type: "test" }, day);
    const test = await notifyHousehold(d as never, { ...msg(hh.id, "critical", "test-last"), type: "test" }, day);
    expect(test.notificationId).not.toBeNull();
    const real = await notifyHousehold(d as never, msg(hh.id, "critical", "alert-1"), day);
    expect(real.notificationId).not.toBeNull();
    for (let i = 2; i <= 20; i++) await notifyHousehold(d as never, msg(hh.id, "critical", `alert-${i}`), day);
    expect((await notifyHousehold(d as never, msg(hh.id, "critical", "alert-21"), day)).sends[0]!.status).toBe("rate_limited");
  });
});

describe("approval API: Entra, POST only, recent sign-in", () => {
  let app: FastifyInstance;
  let authTime = Math.floor(Date.now() / 1000);
  beforeAll(async () => {
    setAdminVerifier(async () => ({ oid: "oid-owner", email: "owner@example.org", name: "Owner" }));
    setIdTokenCheck(async () => ({ oid: "oid-owner", authTime }));
    app = await buildApp();
  });

  it("needs a recent sign-in, decides once, and GET never decides", async () => {
    await d.alert.create({ data: { id: "a1", sourceUrl: "https://nafdac.gov.ng/a1", title: "t", publishedAt: new Date(), bodyText: "x" } });
    const { approval } = await requestApproval(d as never, { kind: "alert_approve", title: "T", summary: "S", evidence: [], onApprove: "a", onReject: "r", safeDefault: "reject", refType: "alert", refId: "a1", dedupeKey: "k", urgent: true });
    const token = mailer.sent[0]!.text.match(/\/approve\/([^?\s]+)/)![1]!;
    const auth = { authorization: "Bearer x" };

    const view = await app.inject({ method: "GET", url: `/api/approvals/token/${token}`, headers: auth });
    expect(view.statusCode, view.body).toBe(200);
    expect(view.json().valid).toBe(true);
    expect((await d.approval.findUnique({ where: { id: approval.id } }))!.status).toBe("pending");

    const noId = await app.inject({ method: "POST", url: "/api/approvals/decide", headers: auth, payload: { token, decision: "reject" } });
    expect(noId.statusCode).toBe(401);
    expect(noId.json().code).toBe("reauth_required");

    authTime = Math.floor(Date.now() / 1000) - 3600;
    const old = await app.inject({ method: "POST", url: "/api/approvals/decide", headers: { ...auth, "x-id-token": "id" }, payload: { token, decision: "reject" } });
    expect(old.statusCode).toBe(401);

    authTime = Math.floor(Date.now() / 1000) - 60;
    const ok = await app.inject({ method: "POST", url: "/api/approvals/decide", headers: { ...auth, "x-id-token": "id" }, payload: { token, decision: "reject" } });
    expect(ok.statusCode, ok.body).toBe(200);
    const again = await app.inject({ method: "POST", url: "/api/approvals/decide", headers: { ...auth, "x-id-token": "id" }, payload: { token, decision: "approve" } });
    expect(again.statusCode).toBe(409);
  });

  it("without an admin token nothing is visible", async () => {
    setAdminVerifier(async () => Promise.reject(new Error("bad")));
    const r = await app.inject({ method: "GET", url: "/api/admin/agents", headers: { authorization: "Bearer bad" } });
    expect(r.statusCode).toBe(401);
    setAdminVerifier(async () => ({ oid: "oid-owner", email: "owner@example.org", name: "Owner" }));
  });
});
