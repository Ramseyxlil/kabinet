import { app, type InvocationContext } from "@azure/functions";
import * as df from "durable-functions";
import type { OrchestrationContext } from "durable-functions";
import { db } from "../../api/src/lib/db.js";
import { modelClient } from "../../api/src/lib/model.js";
import { getState, setState } from "../../api/src/lib/agents.js";
import { emailHtml, mail, OWNER_EMAIL } from "../../api/src/lib/mailer.js";
import { runAlertMatch } from "../../api/src/lib/match.js";
import { env } from "../../api/src/lib/config.js";
import { configureSenders } from "../../api/src/lib/senders.js";
import { sendBroadcast } from "../../api/src/lib/broadcast.js";
import { greenbookBackfill, greenbookSync } from "./jobs/greenbook.js";
import { alertMatch, alertsPoll } from "./jobs/alerts.js";
import { triageAlerts } from "./agents/alertTriage.js";
import { registerApprovalFlow, startPendingApprovals } from "./agents/approvalFlow.js";
import { resolveAmbers } from "./agents/amberResolver.js";
import { handleOutputReports } from "./agents/outputReports.js";
import { opsTick, uptimeProbe } from "./agents/ops.js";
import { privacyTick } from "./agents/privacy.js";
import { sendWeeklyDigest } from "./agents/digest.js";
import { flushDeferredPushes } from "./agents/deferredPush.js";
import { sendReviewerTestPush } from "./agents/testPush.js";

// Schedules are UTC cron. West Africa Time (WAT) is UTC+1.
const logger = (ctx: InvocationContext) => (msg: string, data?: Record<string, unknown>) => ctx.log(JSON.stringify({ msg, ...data }));
configureSenders();

registerApprovalFlow();

// --- Greenbook health agent (wraps the sync) and leaflet agent (inside the backfill) ---
app.timer("greenbook-sync", { schedule: "0 0 1 * * *", handler: async (_t, ctx) => void (await greenbookSync(db(), modelClient(), logger(ctx), 50)) }); // 02:00 WAT
app.timer("greenbook-backfill", { schedule: "0 20 * * * *", handler: async (_t, ctx) => void (await greenbookBackfill(db(), modelClient(), logger(ctx), 35)) }); // hourly at :20, off once complete

// --- Alerts poll (hourly) and the alert triage agent ---
app.timer("alerts-poll", {
  schedule: "0 5 * * * *", // hourly at :05
  handler: async (_t, ctx) => {
    const d = db();
    const log = logger(ctx);
    await alertsPoll(d, modelClient(), log, 40, Infinity, async (ids) => void (await triageAlerts(d, ids)));
    // One-time: triage the backlog that existed before the agents. Remaining ones are listed in admin, with one summary email.
    if (!(await getState<boolean>(d, "triage-backlog-done", false))) {
      const backlog = await d.alert.findMany({ where: { status: "pending_review", triageDecision: null }, select: { id: true } });
      const c = await triageAlerts(d, backlog.map((b) => b.id), { backlog: true });
      await setState(d, "triage-backlog-done", true);
      if ((c.silentBacklog ?? 0) > 0) {
        const lines = [`The alert agent is now live. It looked at ${backlog.length} older NAFDAC alerts.`, `Auto-approved: ${c.auto_approve ?? 0}. Auto-skipped: ${c.auto_skip ?? 0}. Waiting for you: ${c.silentBacklog}.`, "The ones waiting are older alerts, so they did not get one email each. Review them in admin under Agents. If you do nothing, nobody is notified about them."];
        await mail().send({ to: OWNER_EMAIL, subject: "Kabinet: older NAFDAC alerts to review", text: lines.join("\n"), html: emailHtml({ heading: "Older NAFDAC alerts to review", paragraphs: lines, buttons: [{ label: "Open Agents in admin", href: `${env.publicBaseUrl}/admin/#agents` }] }) });
      }
    }
  },
});
app.timer("alert-match", { schedule: "0 30 1 * * *", handler: async (_t, ctx) => void (await alertMatch(db(), logger(ctx))) }); // nightly safety run 02:30 WAT

// --- Approvals: start a waiting orchestration for each new approval ---
df.app.client.timer("approvals-sync", { schedule: "0 */2 * * * *", handler: async (_t, client) => void (await startPendingApprovals(client)) }); // every 2 minutes

// --- Amber resolver (daily) ---
app.timer("amber-resolver", { schedule: "0 0 5 * * *", handler: async () => void (await resolveAmbers(db())) }); // 06:00 WAT

// --- Output report agent: called by the API on each report, with a 5-minute sweep as backup ---
app.timer("output-reports", { schedule: "0 */5 * * * *", handler: async () => void (await handleOutputReports(db(), modelClient())) });

// --- Ops and cost agent (15 min), uptime probe (5 min), deferred pushes (07:00 WAT + catch-up) ---
df.app.client.timer("ops-agent", {
  schedule: "0 */15 * * * *",
  handler: async (_t, client, ctx) => {
    const r = await opsTick(db(), async (kind) => void (await client.startNew("rerunJob", { input: kind })));
    await flushDeferredPushes(db());
    logger(ctx)("ops tick", r);
  },
});
app.timer("uptime-probe", { schedule: "0 */5 * * * *", handler: async () => void (await uptimeProbe(db(), env.publicBaseUrl)) });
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

// --- Broadcasts approved by email are sent here ---
app.timer("broadcast-sender", {
  schedule: "0 */2 * * * *",
  handler: async () => {
    const d = db();
    for (const b of await d.broadcast.findMany({ where: { status: "approved" }, take: 5 })) await sendBroadcast(d, b.id);
  },
});

// --- Privacy agent (hourly) ---
app.timer("privacy-agent", { schedule: "0 10 * * * *", handler: async (_t, ctx) => void (await privacyTick(db(), logger(ctx))) });

// --- Weekly digest: Monday 08:00 WAT ---
app.timer("weekly-digest", { schedule: "0 0 7 * * 1", handler: async () => void (await sendWeeklyDigest(db())) });

// --- On-demand triggers from the API (function key) ---
app.http("agent-trigger", {
  route: "agent-trigger",
  authLevel: "function",
  methods: ["POST"],
  handler: async (req) => {
    const body = (await req.json()) as { agent: string };
    const d = db();
    if (body.agent === "output-report") return { jsonBody: await handleOutputReports(d, modelClient()) };
    if (body.agent === "alert-match") return { jsonBody: await runAlertMatch(d) };
    if (body.agent === "triage") {
      const ids = (body as { ids?: string[] }).ids ?? [];
      return { jsonBody: await triageAlerts(d, ids) };
    }
    if (body.agent === "test-push") return { jsonBody: await sendReviewerTestPush(d) };
    return { status: 400, jsonBody: { error: "unknown agent" } };
  },
});
