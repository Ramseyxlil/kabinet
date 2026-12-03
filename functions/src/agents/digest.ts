import type { Db } from "../../../api/src/lib/db.js";
import { isTest, testTraffic } from "../../../api/src/lib/testTraffic.js";
import { emailHtml, mail, OWNER_EMAIL } from "../../../api/src/lib/mailer.js";
import { topUnresolvedAmber } from "./amberResolver.js";
import { monthToDateCost } from "./ops.js";
import { env } from "../../../api/src/lib/config.js";
import { act } from "../../../api/src/agents/policy.js";
import { AGENT_NAMES } from "../../../api/src/agents/registry.js";
import { metricLines, ycMetrics } from "../../../api/src/services/metrics.js";

const days = (n: number) => new Date(Date.now() - n * 86400_000);

export async function weeklyMetrics(d: Db) {
  // Test traffic (the review account, its devices, load-test and e2e devices) never counts.
  const tt = await testTraffic(d);
  const [snaps7, events7, shareRows, newRows] = await Promise.all([
    d.snap.findMany({ where: { createdAt: { gte: days(7) } }, select: { householdId: true, verdict: true, status: true, deviceId: true, memberId: true } }).then((r) => r.filter((x) => !isTest(tt, x))),
    d.event.findMany({ where: { createdAt: { gte: days(7) }, householdId: { not: null } }, select: { householdId: true }, distinct: ["householdId"] }),
    d.event.findMany({ where: { createdAt: { gte: days(7) }, type: "share" }, select: { householdId: true, deviceId: true } }),
    d.household.findMany({ where: { createdAt: { gte: days(7) } }, select: { id: true } }),
  ]);
  // Every count below leaves test traffic out, the verdict split and shares included.
  const verdicts: Record<string, number> = {};
  for (const s of snaps7) if (s.status === "confirmed") verdicts[s.verdict ?? "none"] = (verdicts[s.verdict ?? "none"] ?? 0) + 1;
  const shares = shareRows.filter((x) => !isTest(tt, x)).length;
  const newHouseholds = newRows.filter((h) => !tt.households.has(h.id)).length;
  const realEvents = events7.filter((e) => !tt.households.has(e.householdId ?? ""));
  const wah = new Set([...snaps7.map((s) => s.householdId).filter(Boolean), ...realEvents.map((e) => e.householdId)]).size;
  const cohort = await d.household.findMany({ where: { createdAt: { gte: days(35), lt: days(28) } }, select: { id: true } });
  let retention4w: number | null = null;
  if (cohort.length) {
    const active = await d.snap.findMany({ where: { householdId: { in: cohort.map((c) => c.id) }, createdAt: { gte: days(7) } }, select: { householdId: true }, distinct: ["householdId"] });
    retention4w = active.length / cohort.length;
  }
  return {
    weeklyActiveHouseholds: wah,
    newHouseholds,
    snaps: snaps7.length,
    verdicts,
    shares,
    retention4w,
  };
}

/** HERALD's report, Monday 08:00 WAT. FYI only. */
export async function sendWeeklyDigest(d: Db): Promise<Record<string, unknown>> {
  const r = await act(d, { agent: "HERALD", action: "report.weekly", input: "weekly report", reason: "Monday 08:00 WAT" }, async () => ({ result: await buildAndSend(d), summary: "weekly report sent" }));
  return r.status === "done" ? r.result : { skipped: r.reason };
}

async function buildAndSend(d: Db): Promise<Record<string, unknown>> {
  const m = await weeklyMetrics(d);
  const runs = await d.agentRun.groupBy({ by: ["agent", "decision"], where: { startedAt: { gte: days(7) } }, _count: { _all: true } });
  const pending = await d.approval.count({ where: { status: "pending" } });
  const products = await d.product.count();
  const newest = await d.alert.findFirst({ where: { status: { in: ["approved", "pending_review"] } }, orderBy: { publishedAt: "desc" } });
  const ageDays = newest ? Math.floor((Date.now() - newest.publishedAt.getTime()) / 86400_000) : null;
  const cost = await monthToDateCost().catch(() => null);
  const amber = await topUnresolvedAmber(d, 20);
  const reveals = await d.auditLog.findMany({ where: { action: "health_reveal", createdAt: { gte: days(7) } }, orderBy: { createdAt: "desc" } });
  const actions = await d.agentAction.findMany({ where: { createdAt: { gte: days(7) } } });
  const scorecard = AGENT_NAMES.map((a) => {
    const mine = actions.filter((x) => x.agent === a);
    return mine.length ? `${a} ${mine.filter((x) => x.status === "done").length} done${mine.some((x) => x.status === "failed") ? `, ${mine.filter((x) => x.status === "failed").length} failed` : ""}${mine.some((x) => x.status === "needs_owner") ? `, ${mine.filter((x) => x.status === "needs_owner").length} for you` : ""}` : null;
  }).filter(Boolean);
  const pct = (n: number | null) => (n === null ? "not enough data" : `${Math.round(n * 100)}%`);

  const yc = metricLines(await ycMetrics(d));
  const paragraphs = [
    ...yc,
    `Weekly active households: ${m.weeklyActiveHouseholds} (${m.newHouseholds} new).`,
    `Snaps: ${m.snaps}. Green ${m.verdicts.green ?? 0}, amber ${m.verdicts.amber ?? 0}, red ${m.verdicts.red ?? 0}.`,
    `Shares: ${m.shares}. 4-week retention: ${pct(m.retention4w)}.`,
    `Agent actions this week: ${runs.map((r) => `${r.agent} ${r.decision ?? "running"} x${r._count._all}`).join(", ") || "none"}.`,
    `Agent scorecard: ${scorecard.join("; ") || "no agent actions"}.`,
    `Approvals waiting for you: ${pending}.`,
    `Azure cost this month so far: ${cost === null ? "not available" : `$${cost.toFixed(2)}`}.`,
    `Greenbook products: ${products}. Newest NAFDAC alert: ${ageDays === null ? "none" : `${ageDays} days old`}.`,
    `Top unresolved amber NAFDAC numbers (no action needed): ${amber.map((a) => `${a.nrn} (${a.checks}${a.name ? `, ${a.name}` : ""})`).join("; ") || "none"}.`,
    `Health detail reveals in admin this week: ${reveals.length ? reveals.map((r) => `${r.actor} on ${r.createdAt.toISOString().slice(0, 10)} (${r.target}): ${r.reason}`).join("; ") : "none"}.`,
  ];
  // The owner approvals that could wait for Monday, in one place: Approve all or Review.
  const waiting = await d.approval.findMany({ where: { status: "pending" }, orderBy: { createdAt: "asc" }, take: 20 });
  if (waiting.length) paragraphs.unshift(`Waiting for you (${waiting.length}): ${waiting.map((w, i) => `${i + 1}. ${w.title}`).join(" ")}`);
  const buttons = [...(waiting.length ? [{ label: `Approve all ${waiting.length}`, href: `${env.publicBaseUrl}/admin/#pilot?ask=approve%20all` }, { label: "Review", href: `${env.publicBaseUrl}/admin/#approvals`, tone: "plain" as const }] : []), { label: "Ask PILOT about this", href: `${env.publicBaseUrl}/admin/#pilot` }];
  await mail().send({ to: OWNER_EMAIL, subject: "Kabinet weekly digest", text: paragraphs.join("\n"), html: emailHtml({ heading: "Kabinet weekly digest", paragraphs, buttons, footer: "FYI only. No action needed. Questions go to PILOT in Mission control; any change needs you to confirm there." }) });
  return { ...m, pending, products, ageDays, cost };
}
