import type { Db } from "../../../api/src/lib/db.js";
import { isTest, testTraffic } from "../../../api/src/lib/testTraffic.js";
import { emailHtml, mail, OWNER_EMAIL } from "../../../api/src/lib/mailer.js";
import { topUnresolvedAmber } from "./amberResolver.js";
import { monthToDateCost } from "./ops.js";
import { env } from "../../../api/src/lib/config.js";
import { act } from "../../../api/src/agents/policy.js";
import { getState } from "../../../api/src/lib/agents.js";
import { AGENT_NAMES } from "../../../api/src/agents/registry.js";
import { metricLines, ycMetrics } from "../../../api/src/services/metrics.js";
import { takeMondayNotes } from "../../../api/src/lib/mondayNotes.js";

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

/** HERALD's report, Monday 08:00 WAT: the owner's only regular contact, for reading, not acting. */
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
  // Cost Management limits queries: fall back to the ops agent's hourly total.
  const cost = (await monthToDateCost().catch(() => null)) ?? (await getState<{ at: string; mtd: number } | null>(d, "cost-mtd", null))?.mtd ?? null;
  const amber = await topUnresolvedAmber(d, 20);
  const reveals = await d.auditLog.findMany({ where: { action: "health_reveal", createdAt: { gte: days(7) } }, orderBy: { createdAt: "desc" } });
  const actions = await d.agentAction.findMany({ where: { createdAt: { gte: days(7) } } });
  const scorecard = AGENT_NAMES.map((a) => {
    const mine = actions.filter((x) => x.agent === a);
    return mine.length ? `${a} ${mine.filter((x) => x.status === "done").length} done${mine.some((x) => x.status === "failed") ? `, ${mine.filter((x) => x.status === "failed").length} failed` : ""}${mine.some((x) => x.status === "needs_owner") ? `, ${mine.filter((x) => x.status === "needs_owner").length} for you` : ""}` : null;
  }).filter(Boolean);

  const yc = metricLines(await ycMetrics(d));
  const paragraphs = [
    ...yc,
    `Shares this week: ${m.shares}.`,
    `Agent actions this week: ${runs.map((r) => `${r.agent} ${r.decision ?? "running"} x${r._count._all}`).join(", ") || "none"}.`,
    `Agent scorecard: ${scorecard.join("; ") || "no agent actions"}.`,
    `Items in Approvals: ${pending}.`,
    `Azure cost this month so far: ${cost === null ? "not available" : `$${cost.toFixed(2)}`}.`,
    `Greenbook products: ${products}. Newest NAFDAC alert: ${ageDays === null ? "none" : `${ageDays} days old`}.`,
    `Top unresolved amber NAFDAC numbers (no action needed): ${amber.map((a) => `${a.nrn} (${a.checks}${a.name ? `, ${a.name}` : ""})`).join("; ") || "none"}.`,
    `Health detail reveals in admin this week: ${reveals.length ? reveals.map((r) => `${r.actor} on ${r.createdAt.toISOString().slice(0, 10)} (${r.target}): ${r.reason}`).join("; ") : "none"}.`,
  ];
  // What the agents did on their own this week, and what closed itself with its safe default.
  const auto = actions.filter((x) => x.status === "done" && x.action !== "agent.run" && x.level >= 1);
  const byKind = new Map<string, number>();
  for (const x of auto) byKind.set(`${x.agent} ${x.action}`, (byKind.get(`${x.agent} ${x.action}`) ?? 0) + 1);
  paragraphs.unshift(`Done automatically this week (${auto.length}, each with Undo in Mission control): ${[...byKind].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, n]) => `${k} x${n}`).join(", ") || "nothing"}.`);
  const defaulted = await d.approval.findMany({ where: { status: { in: ["defaulted_reject", "defaulted_approve"] }, decidedAt: { gte: days(7) } } });
  if (defaulted.length) paragraphs.unshift(`Closed with the safe default: ${defaulted.map((a) => `${a.title} (${a.status === "defaulted_reject" ? a.onReject : a.onApprove})`).join("; ")}.`);
  // The two kinds that are yours (safety rule changes, legal or regulator requests). Nothing waits on them.
  const owner = await d.approval.findMany({ where: { status: "pending", kind: { in: ["safety_rule_change", "legal_request"] } }, orderBy: { createdAt: "asc" }, take: 20 });
  if (owner.length) paragraphs.unshift(`Yours, if you want them (${owner.length}). Nothing waits on these; with no answer the safe default applies on the date shown: ${owner.map((w, i) => `${i + 1}. ${w.title}, ${w.onReject.toLowerCase()} on ${w.deadline.toISOString().slice(0, 10)}`).join(" ")}`);
  // Anything an agent noticed during the week (it has already acted).
  for (const n of (await takeMondayNotes(d)).slice(-20)) paragraphs.push(`${n.from}, ${n.at.slice(0, 10)}: ${n.subject}. ${n.lines.join(" ")}`);
  const buttons = [{ label: "Open Mission control", href: `${env.publicBaseUrl}/admin/`, tone: "plain" as const }];
  await mail().send({ to: OWNER_EMAIL, subject: "Kabinet weekly report", text: paragraphs.join("\n"), html: emailHtml({ heading: "Kabinet weekly report", paragraphs, buttons, footer: "For reading, not acting. The agents handle daily operation; every action they took has Undo in Mission control, and the kill switch stops them all." }) });
  return { ...m, pending, products, ageDays, cost };
}
