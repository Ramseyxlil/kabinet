// Mission control v2 (Phase 5): Home, live updates, people's restrictions and appeals, recent Play
// notifications, rule versions with diff, approval and rollback, and the audit log export. Owner
// only (adminRoles): Support and Pharmacist keep their own narrow paths.
import type { FastifyInstance, FastifyRequest } from "fastify";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { db } from "../lib/db.js";
import { getState, setState } from "../lib/agents.js";
import { getControls } from "../lib/appControls.js";
import { liveClientUrl } from "../lib/live.js";
import { HttpError, requireAdmin } from "../auth.js";
import { requireRecentSignIn } from "./controls.js";
import { BUDGET_USD, costByService, monthToDateCost } from "./adminV2.js";
import { RULES, RULES_VERSION } from "../rules/engine.js";
import { RULES_V2_VERSION, v2RuleCatalogue } from "../rules/extras.js";
import { clearRuleGateCache } from "../services/ruleGate.js";
import { recentRtdn } from "../services/billing.js";
import { crashFreeRate, ycMetrics } from "../services/metrics.js";
import { brief } from "../agents/pilot.js";
import { sentence } from "../agents/activity.js";

const who = (req: FastifyRequest) => req.admin?.email ?? req.admin?.oid ?? "owner";

// ---------------- Rule versions ----------------

type RuleSnap = { id: string; severity?: string; text?: string; flag?: string; source?: string };
export function currentRules(): { key: string; rules: RuleSnap[] } {
  const rules: RuleSnap[] = [
    ...RULES.map((r) => ({ id: r.id, severity: r.severity, text: (r.text as { en: string }).en })),
    ...v2RuleCatalogue().map((r) => ({ id: r.id, flag: r.flag, source: r.source })),
  ].sort((a, b) => a.id.localeCompare(b.id));
  const key = `v1.${RULES_VERSION}-v2.${RULES_V2_VERSION}-${createHash("sha256").update(JSON.stringify(rules)).digest("hex").slice(0, 8)}`;
  return { key, rules };
}

export function diffRules(before: RuleSnap[], after: RuleSnap[]) {
  const b = new Map(before.map((r) => [r.id, r]));
  const a = new Map(after.map((r) => [r.id, r]));
  const out: Array<{ id: string; change: "added" | "removed" | "changed"; before: RuleSnap | null; after: RuleSnap | null }> = [];
  for (const [id, r] of a) {
    const old = b.get(id);
    if (!old) out.push({ id, change: "added", before: null, after: r });
    else if (JSON.stringify(old) !== JSON.stringify(r)) out.push({ id, change: "changed", before: old, after: r });
  }
  for (const [id, r] of b) if (!a.has(id)) out.push({ id, change: "removed", before: r, after: null });
  return out;
}

type Approved = { key: string; rules: RuleSnap[]; by: string; at: string };

export async function missionControlRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAdmin);

  /** A one-hour Web PubSub URL for live updates; null when not set up (pages then refresh each minute). */
  app.get("/api/admin/v2/live", async (req) => ({ url: await liveClientUrl(`admin-${createHash("sha256").update(who(req)).digest("hex").slice(0, 12)}`).catch(() => null) }));

  app.get("/api/admin/v2/home", async (req) => {
    const d = db();
    const [m, crashFree, approvals, openTickets, spend, actions, controls] = await Promise.all([
      ycMetrics(d),
      crashFreeRate(d),
      d.approval.count({ where: { status: "pending" } }),
      d.supportTicket.count({ where: { status: "open" } }),
      monthToDateCost().catch(() => null),
      d.agentAction.findMany({ orderBy: { createdAt: "desc" }, take: 100 }),
      getControls(d, 0),
    ]);
    const b = await brief({ d, owner: { name: req.admin?.name?.split(" ")[0] ?? "Owner", email: req.admin?.email ?? "" }, conversationId: randomUUID(), costs: costByService });
    const appeals = await d.restriction.count({ where: { appealStatus: "pending" } });
    const needs = [approvals ? `${approvals} approvals` : null, appeals ? `${appeals} appeals` : null, openTickets ? `${openTickets} open support messages` : null].filter(Boolean) as string[];
    const listPrice = controls.billing.listPrices?.NG?.monthly ?? null;
    return {
      brief: b.lines,
      status: { ok: b.lines[0]!.startsWith("All fine") && !needs.length, needsYou: needs },
      approvals,
      kpis: {
        households: { weeklyActive: m.weeklyActiveHouseholds, growth: m.weekOnWeekGrowth, new7d: m.newHouseholds7d },
        checks: { week: m.packsChecked7d },
        verdicts: m.verdicts7d,
        spend: { monthUsd: spend, budgetUsd: BUDGET_USD },
        crashFree,
        support: { open: openTickets },
        revenue: { payingFamilies: m.payingFamilies, paywallOn: controls.features.paywall_family_care.on, listPriceMonthly: listPrice },
      },
      metrics: m,
      activity: actions.filter((a) => !a.action.startsWith("read.")).slice(0, 25).map((a) => ({ at: a.createdAt, agent: a.agent, text: sentence(a), status: a.status })),
    };
  });

  // ---------------- People ----------------

  app.get("/api/admin/v2/restrictions", async () => {
    const rows = await db().restriction.findMany({ orderBy: { createdAt: "desc" }, take: 200 });
    return { restrictions: rows.map((r) => ({ id: r.id, kind: r.kind, reason: r.reason, until: r.until, createdAt: r.createdAt, createdBy: r.createdBy, appealText: r.appealText, appealStatus: r.appealStatus, appealDecidedBy: r.appealDecidedBy, liftedAt: r.liftedAt, active: !r.liftedAt && r.until > new Date() })) };
  });

  app.post("/api/admin/v2/restrictions/:id", { preHandler: requireRecentSignIn }, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const b = z.object({ decision: z.enum(["lift", "uphold_appeal", "reject_appeal"]) }).parse(req.body);
    const d = db();
    const r = await d.restriction.findFirst({ where: { id } });
    if (!r) throw new HttpError(404, "not_found");
    const data =
      b.decision === "reject_appeal" ? { appealStatus: "rejected", appealDecidedBy: "owner" } : { liftedAt: new Date(), ...(b.decision === "uphold_appeal" ? { appealStatus: "upheld", appealDecidedBy: "owner" } : {}) };
    await d.restriction.update({ where: { id }, data });
    await d.auditLog.create({ data: { actor: who(req), action: `restriction.${b.decision}`, target: id, reason: r.reason } });
    return { ok: true };
  });

  // ---------------- Data ----------------

  app.get("/api/admin/v2/rtdn", async () => ({ notifications: await recentRtdn(db(), 50) }));

  app.get("/api/admin/v2/rules/versions", async () => {
    const d = db();
    const cur = currentRules();
    const approved = await getState<Approved | null>(d, "rules-approved", null);
    const history = await getState<Array<{ key: string; by: string; at: string }>>(d, "rules-history", []);
    return { current: cur, approved: approved ? { key: approved.key, by: approved.by, at: approved.at } : null, diff: diffRules(approved?.rules ?? [], cur.rules), history, upToDate: approved?.key === cur.key };
  });

  /** The owner approves the rules version now in the code. Type APPROVE RULES. */
  app.post("/api/admin/v2/rules/versions/approve", { preHandler: requireRecentSignIn }, async (req) => {
    const b = z.object({ confirm: z.string() }).parse(req.body);
    if (b.confirm !== "APPROVE RULES") throw new HttpError(400, "type_to_confirm", "Type APPROVE RULES to confirm.");
    const d = db();
    const cur = currentRules();
    const before = await getState<Approved | null>(d, "rules-approved", null);
    const at = new Date().toISOString();
    await setState(d, "rules-approved", { ...cur, by: who(req), at });
    const history = await getState<Array<{ key: string; by: string; at: string }>>(d, "rules-history", []);
    await setState(d, "rules-history", [{ key: cur.key, by: who(req), at }, ...history].slice(0, 30));
    await d.auditLog.create({ data: { actor: who(req), action: "rules.version_approve", target: cur.key, reason: JSON.stringify(diffRules(before?.rules ?? [], cur.rules).map((x) => `${x.change} ${x.id}`)).slice(0, 1000) } });
    return { ok: true, key: cur.key };
  });

  /**
   * Rollback: optional rules (the v2 catalogue) are switched off at once by withdrawing their
   * sign-off, so the rule gate stops them. Launch rules change only by a code revert. Type ROLL BACK.
   */
  app.post("/api/admin/v2/rules/versions/rollback", { preHandler: requireRecentSignIn }, async (req) => {
    const b = z.object({ ruleIds: z.array(z.string().max(60)).min(1).max(50), confirm: z.string() }).parse(req.body);
    if (b.confirm !== "ROLL BACK") throw new HttpError(400, "type_to_confirm", "Type ROLL BACK to confirm.");
    const optional = new Set(v2RuleCatalogue().map((r) => r.id));
    const d = db();
    const done: string[] = [];
    for (const id of b.ruleIds) {
      if (!optional.has(id)) continue;
      const existing = await d.ruleSignoff.findFirst({ where: { ruleId: id, version: String(RULES_V2_VERSION) } });
      if (existing) await d.ruleSignoff.update({ where: { id: existing.id }, data: { status: "rejected", note: `Rolled back by ${who(req)}`, signedBy: who(req), signedAt: new Date() } });
      else await d.ruleSignoff.create({ data: { ruleId: id, version: String(RULES_V2_VERSION), status: "rejected", note: `Rolled back by ${who(req)}`, signedBy: who(req), signedAt: new Date() } });
      done.push(id);
    }
    clearRuleGateCache();
    await d.auditLog.create({ data: { actor: who(req), action: "rules.rollback", target: done.join(",").slice(0, 200), reason: null } });
    return { ok: true, rolledBack: done, needsCodeRevert: b.ruleIds.filter((id) => !optional.has(id)) };
  });

  // ---------------- Settings: audit export ----------------

  app.get("/api/admin/v2/audit/export", async (req, reply) => {
    const q = z.object({ days: z.coerce.number().int().min(1).max(365).default(90) }).parse(req.query);
    const d = db();
    const since = new Date(Date.now() - q.days * 86_400_000);
    const [audit, actions] = await Promise.all([
      d.auditLog.findMany({ where: { createdAt: { gte: since } }, orderBy: { createdAt: "asc" } }),
      d.agentAction.findMany({ where: { createdAt: { gte: since } }, orderBy: { createdAt: "asc" } }),
    ]);
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""').replace(/\r?\n/g, " ")}"`;
    const lines = ["source,at,actor,action,target,status,detail"];
    for (const r of audit) lines.push([esc("audit"), esc(r.createdAt.toISOString()), esc(r.actor), esc(r.action), esc(r.target), esc(""), esc(r.reason)].join(","));
    for (const r of actions) lines.push([esc("agent"), esc(r.createdAt.toISOString()), esc(r.onBehalfOf ?? r.agent), esc(r.action), esc(r.inputSummary), esc(r.status), esc(r.result ?? r.reason)].join(","));
    await d.auditLog.create({ data: { actor: who(req), action: "audit.export", target: `${q.days} days`, reason: null } });
    return reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", `attachment; filename="kabinet-audit-${new Date().toISOString().slice(0, 10)}.csv"`).send(lines.join("\n") + "\n");
  });
}
