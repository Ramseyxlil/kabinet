import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { setSecretOverride, getSecret } from "../../api/src/lib/azure.js";
import { MemoryBlobStore, setBlobStore } from "../../api/src/lib/blob.js";
import { encryptField } from "../../api/src/lib/crypto.js";
import { setDb } from "../../api/src/lib/db.js";
import { MemoryMailer, setMailer } from "../../api/src/lib/mailer.js";
import { setPushSender } from "../../api/src/lib/notify.js";
import { setCeilingCheck, setUsageHook, type ModelClient } from "../../api/src/lib/model.js";
import { getState, setState } from "../../api/src/lib/agents.js";
import { fakeDb } from "../../api/test/fakeDb.js";
import { greenbookBackfill, greenbookSync, leafletQuality, pageAnomaly } from "../src/jobs/greenbook.js";
import { alertEvidence, republishUndone, retriageBacklog, triageAlerts } from "../src/agents/alertTriage.js";
import { probeAfterApprovals } from "../../api/src/agents/workers.js";
import { getControl, setControl } from "../../api/src/agents/policy.js";
import { opsTick, projectMonth, projectTokens, uptimeProbe } from "../src/agents/ops.js";
import { privacyTick } from "../src/agents/privacy.js";
import { resolveAmbers } from "../src/agents/amberResolver.js";
import { handleOutputReports } from "../src/agents/outputReports.js";
import { sendWeeklyDigest } from "../src/agents/digest.js";
import { flushDeferredPushes } from "../src/agents/deferredPush.js";
import { notifyHousehold } from "../../api/src/lib/notify.js";

const fx = (f: string) => readFileSync(join(__dirname, "fixtures", f), "utf8");
const page = JSON.parse(fx("greenbook-page.json"));
const log = () => undefined;
let d: ReturnType<typeof fakeDb>;
let mailer: MemoryMailer;
const pushes: string[] = [];
const realFetch = globalThis.fetch;

beforeAll(() => {
  for (const [k, v] of Object.entries({ "field-encryption-key": Buffer.alloc(32, 3).toString("base64"), "approval-signing-key": "k", "config-snaps-per-day": "20", "config-daily-token-ceiling": "1000", "otp-pepper": "p" })) setSecretOverride(k, v);
  setUsageHook(async () => undefined);
  setCeilingCheck(async () => false);
});
beforeEach(() => {
  d = fakeDb();
  setDb(d);
  mailer = new MemoryMailer();
  setMailer(mailer);
  setBlobStore(new MemoryBlobStore());
  pushes.length = 0;
  setPushSender({ enabled: async () => true, send: async (_ids, m) => (pushes.push(m.title), { id: "p" }) });
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("greenbook health agent", () => {
  it("spots zero rows, count drops, shape changes and parse error spikes", () => {
    expect(pageAnomaly({ recordsTotal: 9000, data: [] }, 0, 9000, 0)).toMatch(/zero rows/);
    expect(pageAnomaly({ recordsTotal: 8000, data: page.data }, 0, 9048, 0)).toMatch(/dropped/);
    expect(pageAnomaly({ recordsTotal: 9048, data: [{ foo: 1 }] as never }, 0, 9048, 0)).toMatch(/missing/);
    expect(pageAnomaly({ recordsTotal: 9048, data: page.data }, 0, 9048, 20)).toMatch(/Parse errors/);
    expect(pageAnomaly({ recordsTotal: 9048, data: page.data }, 0, 9048, 0)).toBeNull();
  });

  it("tries the fallback, then freezes, keeps every product and emails once", async () => {
    await d.product.create({ data: { greenbookId: 1, nrn: "A4-1", nrnRaw: "A4-1", name: "Kept", nameNorm: "kept", ingredients: "[]", detailUrl: "x", raw: "{}", contentHash: "h" } });
    let calls = 0;
    globalThis.fetch = vi.fn(async () => (calls++, new Response(JSON.stringify({ recordsTotal: 9000, data: [] }), { status: 200 }))) as typeof fetch;
    const c = await greenbookSync(d as never, null, log, 0.2);
    expect(calls).toBe(2);
    expect(c.frozen).toBe(1);
    expect(await d.product.count()).toBe(1);
    expect((await getState(d as never, "greenbook-frozen", null)) as unknown).toMatchObject({ reason: expect.stringMatching(/zero rows/) });
    // No email: LEDGER and CORE look at the site again on their own (the queues job) and resume it.
    expect(mailer.sent).toHaveLength(0);
    expect(await d.approval.count({ where: { kind: "greenbook_unfreeze", status: "pending" } })).toBe(1);
    // While frozen the sync writes nothing and files nothing more.
    const again = await greenbookSync(d as never, null, log, 0.2);
    expect(again.frozen).toBe(1);
    expect(await d.approval.count({ where: { kind: "greenbook_unfreeze" } })).toBe(1);
  });

  it("the backfill switches itself off when there is nothing left", async () => {
    const c = await greenbookBackfill(d as never, null, log, 0.1);
    expect(c.backfill_complete).toBe(1);
    expect(await greenbookBackfill(d as never, null, log, 0.1)).toEqual({ skipped_complete: 1 });
  });
});

describe("leaflet agent quality check", () => {
  it("passes a real-looking leaflet and fails short, non-English or dose-less text", () => {
    const good = "Summary of product characteristics. Posology and method of administration: Adults should take one tablet with water. Do not take more than the dose. ".repeat(4);
    expect(leafletQuality(good).ok).toBe(true);
    expect(leafletQuality("too short").ok).toBe(false);
    expect(leafletQuality("Lorem ipsum ".repeat(60)).english).toBe(false);
    expect(leafletQuality("This is a long English text about storage and the packaging of this medicine and the company. ".repeat(6)).hasDosing).toBe(false);
  });
});

describe("alert triage agent", () => {
  const body = "Verification confirmed that the NAFDAC Registration Number 02-3457 displayed on the product is fake.\nBatch Number | BP5203";
  async function alert(extra: Record<string, unknown> = {}) {
    return d.alert.create({
      data: {
        sourceUrl: "https://nafdac.gov.ng/public-alert-042/",
        title: "Public Alert No. 042/2026 falsified Artemether",
        publishedAt: new Date(),
        bodyText: body,
        alertType: "counterfeit",
        nrns: JSON.stringify(["02-3457"]),
        batches: JSON.stringify(["BP5203"]),
        extracted: JSON.stringify({ confidence: 0.95, products: [{ name: "Artemether", nrn: "02-3457", batches: ["BP5203"], manufacturer: null }] }),
        ...extra,
      },
    });
  }

  it("shows each field with the sentence it came from and flags uncertain ones", async () => {
    const a = await alert({ batches: JSON.stringify(["ZZ999"]) });
    const ev = alertEvidence(a as never, () => false);
    const nrn = ev.find((e) => e.label === "NAFDAC number")!;
    expect(nrn.source).toContain("02-3457 displayed on the product is fake");
    expect(nrn.uncertain).toBeNull();
    expect(ev.find((e) => e.label === "Batch")!.uncertain).toMatch(/does not appear/);
  });

  const agree = () => async () => ({ alertType: "counterfeit" as const, products: [{ name: "Artemether", nrn: "02-3457", batches: ["BP5203"], manufacturer: null }] });

  it("maker-checker: CORE re-reads the page, agrees, and SCOUT publishes with Undo; no FYI approval or email", async () => {
    const hh = await d.household.create({ data: {} });
    await d.member.create({ data: { householdId: hh.id, identityHash: "h", identityEnc: await encryptField("p@example.org"), channel: "email" } });
    await d.pack.create({ data: { householdId: hh.id, name: "Artemether", ingredients: "[]", nrn: "02-3457", batch: "BP5203", verdict: "green", verdictReasons: "[]" } });
    const a = await alert();
    const c = await triageAlerts(d as never, [String(a.id)], { reread: agree });
    expect(c.auto_approve).toBe(1);
    const after = (await d.alert.findUnique({ where: { id: a.id } }))!;
    expect(after.status).toBe("approved");
    // A real evidence confidence: every field was found on the page.
    expect(after.confidence).toBe(1);
    expect(await d.approval.count({})).toBe(0);
    expect(mailer.sent.filter((m) => m.subject.startsWith("FYI"))).toHaveLength(0);
    expect(mailer.sent.some((m) => m.subject.includes("NAFDAC alert: Artemether"))).toBe(true);
    const act = (await d.agentAction.findMany({ where: { agent: "SCOUT", action: "alerts.auto_approve" } }))[0]!;
    expect(act).toMatchObject({ status: "done", reversible: true });
    expect(act.reason).toMatch(/CORE re-read the page and agreed/);
  });

  it("maker-checker: a disagreement is retried once from the live page, then sent to the owner naming the field", async () => {
    let reads = 0;
    const a = await alert();
    const c = await triageAlerts(d as never, [String(a.id)], {
      reread: () => async () => {
        reads++;
        return { alertType: "counterfeit" as const, products: [{ name: "Artemether", nrn: "02-3457", batches: ["BP5208"], manufacturer: null }] };
      },
    });
    // CORE reads, then both are read again from the live page and compared once more.
    expect(reads).toBe(3);
    expect(c.needs_approval).toBe(1);
    expect((await d.alert.findUnique({ where: { id: a.id } }))!.status).toBe("pending_review");
    const ap = (await d.approval.findMany({}))[0]!;
    // The retry agreed on BP5208, but that batch is not on NAFDAC's page, so nothing is published.
    expect(ap.summary).toMatch(/Batch BP5208: Not written on NAFDAC.s page/);
  });

  it("maker-checker: a disagreement that clears on the retry is published", async () => {
    let reads = 0;
    const a = await alert();
    const c = await triageAlerts(d as never, [String(a.id)], {
      reread: () => async () => {
        reads++;
        return reads === 1 ? { alertType: "recall" as const, products: [] } : { alertType: "counterfeit" as const, products: [{ name: "Artemether", nrn: "02-3457", batches: ["BP5203"], manufacturer: null }] };
      },
    });
    expect(c.auto_approve).toBe(1);
  });

  it("re-triages the waiting backlog: what passes is published and its approval closes; the rest name the unclear field", async () => {
    const good = await alert();
    const bad = await alert({ sourceUrl: "https://nafdac.gov.ng/two", batches: JSON.stringify(["QQ111"]), extracted: JSON.stringify({ products: [{ name: "Artemether", nrn: "02-3457", batches: ["QQ111"], manufacturer: null }] }) });
    for (const x of [good, bad]) await d.approval.create({ data: { kind: "alert_approve", title: x.title, summary: "old", evidence: "[]", onApprove: "a", onReject: "r", safeDefault: "reject", refType: "alert", refId: x.id, dedupeKey: `alert_approve:${x.id}`, tokenNonce: "n", deadline: new Date(Date.now() + 86_400_000) } as never });
    await d.alert.update({ where: { id: good.id }, data: { triageDecision: "needs_approval" } });
    await d.alert.update({ where: { id: bad.id }, data: { triageDecision: "needs_approval" } });
    const r = await retriageBacklog(d as never, { reread: agree });
    expect(r).toEqual({ checked: 2, published: 1, left: 1 });
    expect((await d.approval.findMany({ where: { refId: good.id } }))[0]!.status).toBe("approved");
    expect((await d.approval.findMany({ where: { refId: bad.id } }))[0]!.summary).toMatch(/Batch QQ111: Not written on NAFDAC.s page/);
  });

  it("re-publishes alerts whose automatic approval was undone, through the same checks", async () => {
    const a = await alert();
    await d.alert.update({ where: { id: a.id }, data: { status: "retracted", retractReason: "Undone: the automatic approval was reversed", retractedAt: new Date() } });
    const r = await republishUndone(d as never, { reread: agree });
    expect(r).toMatchObject({ found: 1, published: 1, toOwner: 0 });
    expect((await d.alert.findUnique({ where: { id: a.id } }))!.status).toBe("approved");
  });

  it("PROBE does not roll back when only green rises or the checks come from a load test", async () => {
    const a = await alert();
    await triageAlerts(d as never, [String(a.id)], { reread: agree });
    for (let i = 0; i < 120; i++) await d.snap.create({ data: { verdict: "amber", createdAt: new Date(Date.now() - (2 + (i % 25)) * 86_400_000) } as never });
    // A load test: thousands of green checks, and red ones from load-test devices.
    for (let i = 0; i < 200; i++) await d.snap.create({ data: { verdict: "green", deviceId: "loadtest-x-" + i } as never });
    for (let i = 0; i < 60; i++) await d.snap.create({ data: { verdict: "red", deviceId: "loadtest-y-" + i } as never });
    for (let i = 0; i < 40; i++) await d.snap.create({ data: { verdict: "green" } as never });
    expect(await probeAfterApprovals(d as never, async () => undefined)).toEqual({ undone: 0, paused: false });
    expect((await d.alert.findUnique({ where: { id: a.id } }))!.status).toBe("approved");
  });

  it("PROBE pauses SCOUT and undoes its last batch when verdicts jump after auto-approvals", async () => {
    const a = await alert();
    await triageAlerts(d as never, [String(a.id)], { reread: agree });
    // A sudden jump: 40 red checks today against a calm month.
    for (let i = 0; i < 120; i++) await d.snap.create({ data: { verdict: "green", createdAt: new Date(Date.now() - (2 + (i % 25)) * 86_400_000) } as never });
    for (let i = 0; i < 40; i++) await d.snap.create({ data: { verdict: "red" } as never });
    const r = await probeAfterApprovals(d as never, async () => undefined);
    expect(r).toEqual({ undone: 1, paused: true });
    expect((await getControl(d as never)).paused.SCOUT).toBeNull();
    expect((await d.alert.findUnique({ where: { id: a.id } }))!.status).toBe("retracted");
    await setControl(d as never, { kind: "owner", who: "test" }, (c) => ({ ...c, paused: {} }), "pause");
  });

  it("holds an alert that fails a rule for a second read, emails nobody, and nothing is notified", async () => {
    const a = await alert({ extracted: JSON.stringify({ confidence: 0.5 }) });
    const c = await triageAlerts(d as never, [String(a.id)]);
    expect(c.needs_approval).toBe(1);
    expect(mailer.sent).toHaveLength(0);
    const held = (await d.approval.findMany({}))[0]!;
    expect(`${held.summary} ${held.evidence}`).toContain("Below 0.85");
    expect((await d.alert.findUnique({ where: { id: a.id } }))!.status).toBe("pending_review");
    const ap = await d.approval.findMany({});
    expect(ap[0]!.safeDefault).toBe("reject");
    expect(ap[0]!.remindAt.getTime() - ap[0]!.createdAt.getTime()).toBeLessThanOrEqual(12 * 3600_000 + 1000);
  });

  it("the old backlog gets silent approvals, never one email each", async () => {
    const a = await alert({ extracted: JSON.stringify({ confidence: 0.5 }) });
    const b = await alert({ sourceUrl: "https://nafdac.gov.ng/other", extracted: JSON.stringify({ confidence: 0.4 }) });
    const c = await triageAlerts(d as never, [String(a.id), String(b.id)], { backlog: true });
    expect(c.silentBacklog).toBe(2);
    expect(mailer.sent).toHaveLength(0);
    expect(await d.approval.count({ where: { status: "pending" } })).toBe(2);
  });

  it("auto-skips non-medicines with no email", async () => {
    const a = await alert({ isMedicine: false });
    await triageAlerts(d as never, [String(a.id)]);
    expect((await d.alert.findUnique({ where: { id: a.id } }))!.status).toBe("skipped");
    expect(mailer.sent).toHaveLength(0);
  });
});

describe("ops and cost agent", () => {
  it("projects tokens and monthly spend", () => {
    expect(projectTokens(500, new Date("2026-11-21T11:00:00Z"))).toBe(1000);
    expect(Math.round(projectMonth(30, new Date("2026-11-16T00:00:00Z")))).toBe(60);
  });

  it("tightens the snap cap when tokens head over the ceiling, then restores it the next day", async () => {
    await d.usageDay.create({ data: { day: new Date(Date.now() + 3600_000).toISOString().slice(0, 10), promptTokens: 5000, completionTokens: 0, calls: 1 } });
    await opsTick(d as never, async () => undefined);
    expect(await getSecret("config-snaps-per-day")).toBe("12");
    const runs = await d.agentRun.findMany({ where: { decision: "tighten_snap_cap" } });
    expect(runs).toHaveLength(1);
    await setState(d as never, "snap-cap-tightened", { day: "2000-01-01", previous: 20 });
    await d.usageDay.deleteMany({});
    await opsTick(d as never, async () => undefined);
    expect(await getSecret("config-snaps-per-day")).toBe("20");
  });

  it("re-runs a stuck job", async () => {
    await d.syncRun.create({ data: { kind: "greenbook", status: "running", startedAt: new Date(Date.now() - 2 * 3600_000) } });
    const rerun = vi.fn(async () => undefined);
    await opsTick(d as never, rerun);
    expect(rerun).toHaveBeenCalledWith("greenbook");
  });

  it("notes once for Monday when the site is down for more than 10 minutes, and resets when it is back", async () => {
    const down = (async () => new Response("", { status: 503 })) as unknown as typeof fetch;
    await uptimeProbe(d as never, "https://x", down);
    expect(mailer.sent).toHaveLength(0);
    await setState(d as never, "uptime", { downSince: new Date(Date.now() - 11 * 60_000).toISOString() });
    await uptimeProbe(d as never, "https://x", down);
    await uptimeProbe(d as never, "https://x", down);
    expect(mailer.sent).toHaveLength(0);
    expect((await getState<{ subject: string }[]>(d as never, "monday-notes", [])).filter((n) => /down/i.test(n.subject))).toHaveLength(1);
    await uptimeProbe(d as never, "https://x", (async () => new Response("ok")) as unknown as typeof fetch);
    expect(await getState(d as never, "uptime", { downSince: "x" })).toEqual({ downSince: null });
  });
});

describe("privacy agent", () => {
  it("builds an export zip, emails a time-limited link and confirms deletions", async () => {
    const hh = await d.household.create({ data: {} });
    const m = await d.member.create({ data: { householdId: hh.id, identityHash: "h", identityEnc: await encryptField("me@example.org"), channel: "email" } });
    await d.exportRequest.create({ data: { householdId: hh.id, memberId: m.id } });
    const store = new MemoryBlobStore();
    setBlobStore(store);
    await privacyTick(d as never, log);
    const req = (await d.exportRequest.findMany({}))[0]!;
    expect(req.status).toBe("done");
    const zip = unzipSync(new Uint8Array((await store.get("exports", req.blobPath))!));
    expect(JSON.parse(strFromU8(zip["kabinet-export.json"]!)).householdId).toBe(hh.id);
    expect(mailer.sent[0]!.subject).toBe("Your Kabinet data export is ready");

    await d.deletionRequest.create({ data: { householdId: hh.id, identityHash: "h", source: "app", softDeletedAt: new Date() } });
    await privacyTick(d as never, log);
    expect(mailer.sent.map((x) => x.subject)).toContain("Your Kabinet account has been deleted");
    expect(await d.member.count({ where: { householdId: hh.id } })).toBe(0);
  });
});

describe("amber resolver", () => {
  it("upgrades an amber pack to green when the product is now in the Greenbook, and never downgrades", async () => {
    const hh = await d.household.create({ data: {} });
    await d.member.create({ data: { householdId: hh.id, identityHash: "h", identityEnc: await encryptField("x@example.org"), channel: "email" } });
    const pack = await d.pack.create({ data: { householdId: hh.id, name: "Paracetamol 500", ingredients: '["paracetamol"]', nrn: "A4-1234", expiryDate: new Date("2028-01-01"), verdict: "amber", verdictReasons: "[]" } });
    const still = await d.pack.create({ data: { householdId: hh.id, name: "Unknown", ingredients: "[]", nrn: "Z9-9999", expiryDate: new Date("2028-01-01"), verdict: "amber", verdictReasons: "[]" } });
    await d.product.create({ data: { greenbookId: 5, nrn: "A4-1234", nrnRaw: "A4-1234", name: "Paracetamol 500", nameNorm: "paracetamol 500", ingredients: '["paracetamol"]', status: "Active", expiryDate: new Date("2030-01-01"), detailUrl: "x", raw: "{}", contentHash: "h" } });
    const c = await resolveAmbers(d as never);
    expect(c.upgraded).toBe(1);
    expect((await d.pack.findUnique({ where: { id: pack.id } }))!.verdict).toBe("green");
    expect((await d.pack.findUnique({ where: { id: still.id } }))!.verdict).toBe("amber");
    const inbox = await d.notification.findMany({ where: { householdId: hh.id } });
    expect(inbox[0]!.type).toBe("amber_upgraded");
    expect(inbox[0]!.titleEn).toContain("Good news");
  });
});

describe("output report agent", () => {
  const model = (category: string): ModelClient => ({
    json: async <T,>() => ({ data: { category, summary: "s" } as T, usage: { promptTokens: 1, completionTokens: 1 } }),
    text: async () => ({ text: "Swallow it with a full glass of water after food. Take 2 tablets daily.", usage: { promptTokens: 1, completionTokens: 1 } }),
  });
  async function setup() {
    const p = await d.product.create({ data: { greenbookId: 9, nrn: "A4-9", nrnRaw: "A4-9", name: "P", nameNorm: "p", ingredients: "[]", detailUrl: "x", raw: "{}", contentHash: "h" } });
    const text = "Posology: Adults take one tablet. ".repeat(20);
    await d.leafletText.create({ data: { productId: p.id, sourceUrl: "x", text, method: "pdf-text", status: "ok", chars: text.length } });
    const { sha256 } = await import("../../api/src/lib/crypto.js");
    const { EXPLAIN_PROMPT_VERSION } = await import("../../api/src/lib/explain.js");
    await d.explainCache.create({ data: { productId: p.id, lang: "en", textHash: sha256(`${EXPLAIN_PROMPT_VERSION}|en|${text}`), text: "old", hidden: true } });
    await d.outputReport.create({ data: { kind: "explanation", refId: String(p.id), lang: "en", text: "old", reason: "wrong dose" } });
    return p;
  }
  it("a translation report is regenerated without numbers and published, no email", async () => {
    const p = await setup();
    const c = await handleOutputReports(d as never, model("translation"));
    expect(c.republished).toBe(1);
    const row = (await d.explainCache.findMany({ where: { productId: p.id } }))[0]!;
    expect(row.hidden).toBe(false);
    expect(row.text).toBe("Swallow it with a full glass of water after food.");
    expect(mailer.sent).toHaveLength(0);
  });
  it("a dosing report keeps the text hidden and waits for the Monday digest (no email at once; the text is safe hidden)", async () => {
    const p = await setup();
    const c = await handleOutputReports(d as never, model("dosing"));
    expect(c.critical).toBe(1);
    expect((await d.explainCache.findMany({ where: { productId: p.id } }))[0]!.hidden).toBe(true);
    expect(mailer.sent).toHaveLength(0);
    expect(await d.approval.count({ where: { status: "pending", kind: "output_report" } })).toBe(1);
  });
});

describe("weekly digest and deferred pushes", () => {
  it("sends one report for reading, with the week's notes, and no buttons to act", async () => {
    await setState(d as never, "monday-notes", [{ at: new Date().toISOString(), from: "PATCH", subject: "Spend over budget: paused non-essential features", lines: ["Paused until next month: ask_kabinet."] }]);
    await sendWeeklyDigest(d as never);
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]!.subject).toBe("Kabinet weekly report");
    expect(mailer.sent[0]!.text).toContain("Weekly active households");
    expect(mailer.sent[0]!.text).toContain("Done automatically this week");
    expect(mailer.sent[0]!.text).toContain("Paused until next month: ask_kabinet.");
    expect(mailer.sent[0]!.html).not.toContain("Approve all");
    expect(await getState(d as never, "monday-notes", ["x"])).toEqual([]);
  });
  it("sends pushes held by quiet hours once it is 07:00 WAT", async () => {
    const hh = await d.household.create({ data: {} });
    const m = await d.member.create({ data: { householdId: hh.id, identityHash: "h", identityEnc: "x", channel: "email" } });
    await d.pushDevice.create({ data: { memberId: m.id, householdId: hh.id, platform: "android", tokenHash: "t", installationId: "i" } });
    await notifyHousehold(d as never, { householdId: hh.id, type: "t", priority: "normal", title: { en: "Hi", pcm: "Hi" }, body: { en: "b", pcm: "b" }, dedupeKey: "k" }, new Date("2026-11-21T22:00:00Z"));
    expect(pushes).toHaveLength(0);
    expect((await flushDeferredPushes(d as never, new Date("2026-11-22T05:30:00Z"))).skipped).toBe(true);
    const r = await flushDeferredPushes(d as never, new Date("2026-11-22T06:00:00Z"));
    expect(r.sent).toBe(1);
    expect(pushes).toEqual(["Hi"]);
  });
});
