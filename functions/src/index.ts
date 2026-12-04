import { app, type InvocationContext } from "@azure/functions";
import * as df from "durable-functions";
import type { OrchestrationContext } from "durable-functions";
import { db } from "../../api/src/lib/db.js";
import { modelClient } from "../../api/src/lib/model.js";
import { getState, setState } from "../../api/src/lib/agents.js";
import { addMondayNote } from "../../api/src/lib/mondayNotes.js";
import { runAlertMatch } from "../../api/src/lib/match.js";
import { env } from "../../api/src/lib/config.js";
import { configureSenders } from "../../api/src/lib/senders.js";
import { sendBroadcast } from "../../api/src/lib/broadcast.js";
import { greenbookBackfill, greenbookHealthCheck, greenbookSync } from "./jobs/greenbook.js";
import { clearQueues } from "../../api/src/agents/queues.js";
import { crashCount, forgeRelease, forgeWatch, githubRunJobs } from "../../api/src/agents/forge.js";
import { toEnglish } from "../../api/src/lib/translator.js";
import { alertMatch, alertsPoll } from "./jobs/alerts.js";
import { republishUndone, retriageBacklog, triageAlerts } from "./agents/alertTriage.js";
import { registerApprovalFlow, startPendingApprovals } from "./agents/approvalFlow.js";
import { resolveAmbers } from "./agents/amberResolver.js";
import { handleOutputReports } from "./agents/outputReports.js";
import { opsTick, uptimeProbe } from "./agents/ops.js";
import { telemetryCheck } from "./agents/telemetryCheck.js";
import { privacyTick } from "./agents/privacy.js";
import { sendWeeklyDigest } from "./agents/digest.js";
import { flushDeferredPushes } from "./agents/deferredPush.js";
import { sendReviewerTestPush } from "./agents/testPush.js";
import { fastingTick, missedDoseChain, monthlySweepPush, refillReminders, weeklyVoiceDigest } from "./agents/care.js";
import { handleRtdn, recentRtdn, recordRtdn, rtdnSummary, type Rtdn } from "../../api/src/services/billing.js";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { runDue, type JobName } from "./scheduler.js";
import { knowledgeIndex, sqlPendingLeaflets } from "./jobs/knowledge.js";
import { whoPoll } from "./jobs/who.js";
import { coreWatch, logRun } from "../../api/src/agents/core.js";
import { coinTick, creditsCheck, echoTick, probeAfterApprovals, probeNightly, shieldAppeals, shieldBans, shieldTick } from "../../api/src/agents/workers.js";
import type { AgentName } from "../../api/src/agents/registry.js";

// The agents never email the owner directly: what they would have said goes in HERALD's Monday report.
const warnOwner = async (subject: string, lines: string[]) => {
  await addMondayNote(db(), "agents", subject, lines);
};

// Schedules are UTC cron. West Africa Time (WAT) is UTC+1.
const logger = (ctx: InvocationContext) => (msg: string, data?: Record<string, unknown>) => ctx.log(JSON.stringify({ msg, ...data }));
configureSenders();

registerApprovalFlow();

// --- Greenbook health agent (wraps the sync) and leaflet agent (inside the backfill) ---
/** Runs an agent's job and logs the run in the action log Mission control shows (see logRun). */
async function logged<T>(agent: AgentName, job: string, run: () => Promise<T>): Promise<T> {
  const r = await run();
  await logRun(db(), agent, job, r).catch(() => undefined);
  return r;
}

app.timer("greenbook-sync", { schedule: "0 0 1 * * *", handler: async (_t, ctx) => void (await logged("LEDGER", "greenbook-sync", () => greenbookSync(db(), modelClient(), logger(ctx), 50))) }); // 02:00 WAT
app.timer("greenbook-backfill", { schedule: "0 20 * * * *", handler: async (_t, ctx) => void (await greenbookBackfill(db(), modelClient(), logger(ctx), 35)) }); // hourly at :20, off once complete

// --- Alerts poll (hourly) and the alert triage agent ---
app.timer("alerts-poll", {
  schedule: "0 5 * * * *", // hourly at :05
  handler: async (_t, ctx) => {
    const d = db();
    const log = logger(ctx);
    await logged("SCOUT", "alerts-poll", () => alertsPoll(d, modelClient(), log, 40, Infinity, async (ids) => void (await triageAlerts(d, ids))));
    // One-time: triage the backlog that existed before the agents. Remaining ones are listed in admin, with one summary email.
    if (!(await getState<boolean>(d, "triage-backlog-done", false))) {
      const backlog = await d.alert.findMany({ where: { status: "pending_review", triageDecision: null }, select: { id: true } });
      const c = await triageAlerts(d, backlog.map((b) => b.id), { backlog: true });
      await setState(d, "triage-backlog-done", true);
      if ((c.silentBacklog ?? 0) > 0) {
        const lines = [`The alert agent is now live. It looked at ${backlog.length} older NAFDAC alerts.`, `Auto-approved: ${c.auto_approve ?? 0}. Auto-skipped: ${c.auto_skip ?? 0}. Waiting for you: ${c.silentBacklog}.`, "The ones waiting are older alerts, so they did not get one email each. Review them in admin under Agents. If you do nothing, nobody is notified about them."];
        await addMondayNote(d, "SCOUT", "Older NAFDAC alerts", lines);
      }
    }
  },
});
// --- WHO Medical Product Alerts (daily 03:15 WAT): a second source, amber only ---
app.timer("who-alerts", { schedule: "0 15 2 * * *", handler: async (_t, ctx) => logger(ctx)("who alerts", await logged("SCOUT", "who-alerts", () => whoPoll(db(), modelClient()))) });
app.timer("alert-match", { schedule: "0 30 1 * * *", handler: async (_t, ctx) => void (await alertMatch(db(), logger(ctx))) }); // nightly safety run 02:30 WAT


// --- Amber resolver (daily) ---
app.timer("amber-resolver", { schedule: "0 0 5 * * *", handler: async () => void (await resolveAmbers(db())) }); // 06:00 WAT


// --- Ops and cost agent (15 min), uptime probe (5 min), deferred pushes (07:00 WAT + catch-up) ---
app.timer("deferred-push", { schedule: "0 0 6 * * *", handler: async () => void (await flushDeferredPushes(db())) }); // 07:00 WAT

df.app.orchestration("rerunJob", function* (context: OrchestrationContext) {
  return yield context.df.callActivity("runJob", context.df.getInput());
});
df.app.activity("runJob", {
  handler: async (kind: string, ctx: InvocationContext) => {
    const d = db();
    const log = logger(ctx);
    if (kind === "greenbook") return greenbookSync(d, modelClient(), log, 50);
    if (kind === "greenbook-backfill") return greenbookBackfill(d, modelClient(), log, 35);
    if (kind === "alerts") return alertsPoll(d, modelClient(), log, 40, Infinity, async (ids) => void (await triageAlerts(d, ids)));
    if (kind === "alert-match") return alertMatch(d, log);
    return { unknown: kind };
  },
});



// --- Weekly digest: Monday 08:00 WAT ---
app.timer("weekly-digest", { schedule: "0 0 7 * * 1", handler: async () => void (await logged("HERALD", "weekly-digest", () => sendWeeklyDigest(db()))) });

// --- v1.1.0 care agents ---
app.timer("refill-reminders", { schedule: "0 0 8 * * *", handler: async () => void (await refillReminders(db())) }); // 09:00 WAT
app.timer("monthly-sweep", { schedule: "0 0 9 * * 6", handler: async () => void (await monthlySweepPush(db())) }); // Saturdays 10:00 WAT, first Saturday only
app.timer("weekly-voice-digest", { schedule: "0 0 17 * * 0", handler: async () => void (await weeklyVoiceDigest(db())) }); // Sunday 18:00 WAT

// --- Frequent jobs: one timer every 2 minutes runs whichever are due (see scheduler.ts) ---
// approvals-sync and broadcast-sender every 2 minutes, uptime-probe and output-reports every 5,
// missed-dose-chain every 10, ops-agent (with the telemetry check) every 15, fasting-revert at :05
// and privacy-agent at :10 every hour.
df.app.client.timer("scheduler", {
  schedule: "0 */2 * * * *",
  handler: async (_t, client, ctx) => {
    const log = logger(ctx);
    const jobs: Record<JobName, () => Promise<unknown>> = {
      "approvals-sync": () => startPendingApprovals(client),
      "broadcast-sender": async () => {
        const d = db();
        for (const b of await d.broadcast.findMany({ where: { status: "approved" }, take: 5 })) await sendBroadcast(d, b.id);
      },
      "uptime-probe": () => uptimeProbe(db(), env.publicBaseUrl),
      "output-reports": () => handleOutputReports(db(), modelClient()),
      "missed-dose-chain": () => logged("PULSE", "missed-dose-chain", () => missedDoseChain(db())),
      "ops-agent": async () => {
        const r = await logged("PATCH", "ops-tick", () => opsTick(db(), async (kind) => void (await client.startNew("rerunJob", { input: kind }))));
        await flushDeferredPushes(db());
        const t = await telemetryCheck(db()).catch((e) => ({ status: "error", detail: [String(e)] }));
        log("ops tick", { ...r, telemetry: t.status });
      },
      "fasting-revert": () => fastingTick(db()),
      "privacy-agent": () => logged("VAULT", "privacy-tick", () => privacyTick(db(), log)),
      "knowledge-index": async () => log("knowledge index", await logged("LEDGER", "knowledge-index", () => knowledgeIndex(db(), sqlPendingLeaflets(db()), 15))),
      "core-watch": async () => log("core watch", { paused: await logged("CORE", "core-watch", () => coreWatch(db())), probe: await probeAfterApprovals(db(), warnOwner) }),
      echo: async () => log("echo", await logged("ECHO", "echo-tick", () => echoTick(db()))),
      shield: async () => log("shield", { ...(await logged("SHIELD", "shield-tick", () => shieldTick(db()))), ...(await logged("SHIELD", "shield-bans", () => shieldBans(db()))) }),
      queues: async () => log("queues", await logged("CORE", "clear-queues", () => clearQueues(db(), { retriage: () => retriageBacklog(db()), greenbookCheck: () => greenbookHealthCheck(db()), toEnglish }))),
      "shield-appeals": async () => log("shield appeals", await shieldAppeals(db())),
    };
    const out = await runDue(new Date().getUTCMinutes(), (name) => jobs[name]());
    for (const o of out) if (!o.ok) ctx.error(JSON.stringify({ msg: "job failed", job: o.name, error: o.error }));
    log("scheduler", { ran: out.map((o) => `${o.name}:${o.ok ? "ok" : "failed"}:${o.ms}ms`) });
  },
});

// --- Google Play real-time developer notifications (Pub/Sub authenticated push) ---
// Pub/Sub signs each push with a Google OIDC token for the push service account. We check the
// signature, issuer, audience and account, then re-read the purchase from Play before changing anything.
const googleKeys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
app.http("play-rtdn", {
  route: "play-rtdn",
  authLevel: "anonymous",
  methods: ["POST"],
  handler: async (req, ctx) => {
    const auth = req.headers.get("authorization") ?? "";
    const audience = process.env.RTDN_AUDIENCE;
    const pushAccount = process.env.RTDN_PUSH_SA;
    if (!audience || !pushAccount || !auth.startsWith("Bearer ")) {
      ctx.warn(JSON.stringify({ msg: "rtdn rejected", reason: !audience || !pushAccount ? "not_configured" : "no_bearer" }));
      return { status: 401 };
    }
    try {
      const { payload } = await jwtVerify(auth.slice(7), googleKeys, { issuer: ["https://accounts.google.com", "accounts.google.com"], audience });
      if (payload.email !== pushAccount || payload.email_verified !== true) {
        ctx.warn(JSON.stringify({ msg: "rtdn rejected", reason: "wrong_account" }));
        return { status: 403 };
      }
    } catch {
      ctx.warn(JSON.stringify({ msg: "rtdn rejected", reason: "bad_token" }));
      return { status: 401 };
    }
    const body = (await req.json()) as { message?: { data?: string; messageId?: string } };
    if (!body.message?.data) {
      ctx.log(JSON.stringify({ msg: "rtdn", handled: "empty", messageId: body.message?.messageId }));
      return { status: 204 };
    }
    const n = JSON.parse(Buffer.from(body.message.data, "base64").toString("utf8")) as Rtdn;
    // Errors return 500 so Pub/Sub retries with backoff.
    const d = db();
    const r = await handleRtdn(d, n);
    const summary = rtdnSummary(n, r.handled, body.message.messageId);
    ctx.log(JSON.stringify(summary));
    // The notification is already handled: a failed record must not make Pub/Sub send it again.
    await recordRtdn(d, summary).catch((e) => ctx.error(JSON.stringify({ msg: "rtdn record failed", error: (e as Error).message.slice(0, 200) })));
    return { status: 204 };
  },
});

// --- Daily agent checks, 03:30 WAT: PROBE's self-test and verdict watch, COIN, PATCH's credit warning ---
app.timer("agents-daily", {
  schedule: "0 30 2 * * *",
  handler: async (_t, ctx) => {
    const d = db();
    const log = logger(ctx);
    log("probe", await logged("PROBE", "nightly-self-test", () => probeNightly(d, warnOwner)));
    log("coin", await logged("COIN", "billing-reconcile", () => coinTick(d, warnOwner)));
    log("credits", { daysLeft: await logged("PATCH", "credits-check", () => creditsCheck(d, process.env.AZURE_CREDITS_END, warnOwner)) });
  },
});

/** "Run SCOUT now" from PILOT: each agent's usual job, once. */
const RUN_NOW: Partial<Record<AgentName, () => Promise<unknown>>> = {
  SCOUT: async () => {
    const d = db();
    await alertsPoll(d, modelClient(), () => undefined, 40, Infinity, async (ids) => void (await triageAlerts(d, ids)));
    return whoPoll(d, modelClient());
  },
  LEDGER: () => knowledgeIndex(db(), sqlPendingLeaflets(db()), 15),
  CORE: () => coreWatch(db()),
  ECHO: () => echoTick(db()),
  SHIELD: async () => ({ ...(await shieldTick(db())), ...(await shieldAppeals(db())) }),
  PROBE: () => probeNightly(db(), warnOwner),
  COIN: () => coinTick(db(), warnOwner),
  PULSE: () => missedDoseChain(db()),
  VAULT: () => privacyTick(db(), () => undefined),
  HERALD: () => sendWeeklyDigest(db()),
};

// --- Play releases (FORGE): the bundle in the body, internal testing first; production only for a build
// already on internal testing, at 100%. Function key only. Uses the same federated Google identity. ---
app.http("play-release", {
  route: "play-release",
  authLevel: "function",
  methods: ["POST"],
  handler: async (req) => {
    const { releaseBundle, promoteToProduction } = await import("../../api/src/lib/play.js");
    const track = req.query.get("track");
    const name = (req.query.get("name") ?? "").slice(0, 50);
    const notes = (req.query.get("notes") ?? "").slice(0, 500);
    if (!name || !notes) return { status: 400, jsonBody: { error: "name and notes are required" } };
    try {
      if (track === "internal") {
        const aab = new Uint8Array(await req.arrayBuffer());
        if (aab.length < 1_000_000) return { status: 400, jsonBody: { error: "that is not an app bundle" } };
        return { jsonBody: { track, ...(await logged("FORGE", `release ${name} to internal`, () => releaseBundle(aab, "internal", name, notes))) } };
      }
      if (track === "production") {
        const versionCode = Number(req.query.get("versionCode"));
        if (!versionCode) return { status: 400, jsonBody: { error: "versionCode is required" } };
        await promoteToProduction(versionCode, name, notes);
        return { jsonBody: { track, versionCode, rollout: "100%" } };
      }
      return { status: 400, jsonBody: { error: "track must be internal or production" } };
    } catch (e) {
      return { status: 502, jsonBody: { error: String(e).slice(0, 600) } };
    }
  },
});

// --- On-demand triggers from the API (function key) ---
app.http("agent-trigger", {
  route: "agent-trigger",
  authLevel: "function",
  methods: ["POST"],
  handler: async (req) => {
    const body = (await req.json()) as { agent: string };
    const d = db();
    if (body.agent.startsWith("run:")) {
      const run = RUN_NOW[body.agent.slice(4) as AgentName];
      if (!run) return { status: 400, jsonBody: { error: "that agent cannot be run on demand" } };
      return { jsonBody: { ok: true, result: await logged(body.agent.slice(4) as AgentName, "run-now", run) } };
    }
    if (body.agent === "log-run") {
      // LENS, KEEPER and FORGE run on GitHub: each run is logged here (function key only).
      const b = body as unknown as { as?: string; job?: string; result?: unknown };
      if (!b.as || !["LENS", "KEEPER", "FORGE"].includes(b.as)) return { status: 400, jsonBody: { error: "log-run is for LENS, KEEPER and FORGE" } };
      await logRun(d, b.as as AgentName, String(b.job ?? "run").slice(0, 200), b.result ?? null);
      return { jsonBody: { ok: true } };
    }
    if (body.agent === "output-report") return { jsonBody: await handleOutputReports(d, modelClient()) };
    if (body.agent === "clear-queues") return { jsonBody: await clearQueues(d, { retriage: () => retriageBacklog(d), greenbookCheck: () => greenbookHealthCheck(d), toEnglish }) };
    // FORGE (GitHub Actions) after a green release build is on internal testing: CORE checks, then production at 100%.
    if (body.agent === "forge-release") {
      const b = body as unknown as { versionCode: number; versionName: string; runId: number; sha: string; rollback?: boolean };
      const { listTracks, promoteToProduction } = await import("../../api/src/lib/play.js");
      const tracks = async () => (await listTracks()).map((t) => ({ track: t.track, versionCodes: t.releases.flatMap((r) => (r.versionCodes ?? []).map(Number)) }));
      try {
        return { jsonBody: await forgeRelease(d, { jobs: githubRunJobs, tracks, promote: promoteToProduction }, b) };
      } catch (e) {
        return { status: 502, jsonBody: { released: false, why: String(e).slice(0, 400) } };
      }
    }
    // FORGE's hourly 48-hour crash watch (GitHub Actions asks; a rollback is built there).
    if (body.agent === "forge-watch") return { jsonBody: await forgeWatch(d, crashCount(d)) };
    if (body.agent === "alert-match") return { jsonBody: await runAlertMatch(d) };
    if (body.agent === "retriage-backlog") return { jsonBody: await retriageBacklog(d) };
    if (body.agent === "republish-undone") return { jsonBody: await republishUndone(d) };
    if (body.agent.startsWith("play-generated:")) {
      const { generatedApks, downloadGeneratedApk } = await import("../../api/src/lib/play.js");
      const [, vc, download] = body.agent.split(":");
      try {
        const apks = await generatedApks(Number(vc));
        if (download === "apk" && apks[0]?.universalDownloadId) {
          const bytes = await downloadGeneratedApk(Number(vc), apks[0].universalDownloadId);
          return { body: bytes, headers: { "content-type": "application/vnd.android.package-archive" } };
        }
        return { jsonBody: { apks } };
      } catch (e) {
        return { jsonBody: { error: String(e).slice(0, 600) } };
      }
    }
    if (body.agent === "play-listing") {
      const { readListing } = await import("../../api/src/lib/play.js");
      try {
        return { jsonBody: await readListing() };
      } catch (e) {
        return { jsonBody: { error: String(e).slice(0, 600) } };
      }
    }
    if (body.agent === "play-tracks") {
      const { listTracks } = await import("../../api/src/lib/play.js");
      try {
        return { jsonBody: { tracks: await listTracks() } };
      } catch (e) {
        return { jsonBody: { error: String(e).slice(0, 600) } };
      }
    }
    if (body.agent === "triage") {
      const ids = (body as { ids?: string[] }).ids ?? [];
      return { jsonBody: await triageAlerts(d, ids) };
    }
    if (body.agent === "test-push") return { jsonBody: await sendReviewerTestPush(d) };
    if (body.agent === "play-check") {
      // Read-only: proves workload identity federation and Play Console access from Azure.
      const { play } = await import("../../api/src/lib/play.js");
      try {
        const recent = await recentRtdn(d).catch((e) => [{ error: (e as Error).message.slice(0, 200) }]);
        return { jsonBody: { ...(await play().listSubscriptions()), recentRtdn: recent } };
      } catch (e) {
        return { jsonBody: { status: 0, products: [], error: (e as Error).message.slice(0, 1200) } };
      }
    }
    return { status: 400, jsonBody: { error: "unknown agent" } };
  },
});
