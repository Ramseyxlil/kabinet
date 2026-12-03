// Mission control's agent API: PILOT (ask, cards, brief), the roster with ID cards, the action log
// with Undo, pause per agent, the kill switch and permissions. Owner only: Pharmacist and Support
// roles have no access here (adminRoles). Agents cannot reach these routes at all.
import { resolvePauseNotes } from "../agents/core.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { db } from "../lib/db.js";
import { HttpError, requireAdmin } from "../auth.js";
import { identityHash } from "./auth.js";
import { costByService } from "./adminV2.js";
import { requireRecentSignIn } from "./controls.js";
import { getControl, isPaused, setControl, spentThisMonth, undoAction } from "../agents/policy.js";
import { AGENTS, AGENT_NAMES, isAgentName, type AgentName } from "../agents/registry.js";
import { ask, brief, decideCard, type Ctx } from "../agents/pilot.js";
import "../agents/core.js";

async function ctxFor(req: FastifyRequest, conversationId: string): Promise<Ctx> {
  const d = db();
  const email = req.admin?.email ?? "";
  const app = email ? await d.member.findFirst({ where: { identityHash: await identityHash("email", email.toLowerCase()), deletedAt: null } }).catch(() => null) : null;
  return {
    d,
    owner: { name: (req.admin?.name ?? email.split("@")[0] ?? "the owner").split(" ")[0]!, email, appMemberId: app?.id ?? null },
    conversationId,
    costs: costByService,
  };
}

const owner = (req: FastifyRequest) => req.admin?.email ?? req.admin?.oid ?? "owner";

export async function pilotRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAdmin);

  app.get("/api/admin/v2/pilot/brief", async (req) => brief(await ctxFor(req, randomUUID())));

  app.post("/api/admin/v2/pilot/ask", { config: { rateLimit: { max: Number(process.env.PILOT_RATE_MAX ?? 30), timeWindow: "1 minute" } } }, async (req) => {
    const b = z.object({ text: z.string().trim().min(1).max(1000), conversationId: z.string().uuid().optional(), context: z.object({ page: z.string().max(40).optional(), agent: z.string().max(20).optional() }).optional() }).parse(req.body);
    const conversationId = b.conversationId ?? randomUUID();
    return { conversationId, answer: await ask(await ctxFor(req, conversationId), b.text, b.context) };
  });

  app.post("/api/admin/v2/pilot/cards/:id", { preHandler: requireRecentSignIn }, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const b = z.object({ conversationId: z.string().uuid(), decision: z.enum(["confirm", "cancel"]), typed: z.string().max(500).optional() }).parse(req.body);
    return { answer: await decideCard(await ctxFor(req, b.conversationId), id, b.decision, b.typed) };
  });

  app.get("/api/admin/v2/pilot/conversations/:id", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return { turns: await db().pilotTurn.findMany({ where: { conversationId: id }, orderBy: { createdAt: "asc" }, take: 200 }) };
  });

  // ---------------- Agents ----------------

  app.get("/api/admin/v2/agents/roster", async () => {
    const d = db();
    const c = await getControl(d);
    const week = new Date(Date.now() - 7 * 86_400_000);
    const actions = await d.agentAction.findMany({ where: { createdAt: { gte: week } } });
    return {
      killed: c.killed,
      agents: await Promise.all(
        AGENT_NAMES.map(async (name) => {
          const mine = actions.filter((x) => x.agent === name);
          return {
            ...AGENTS[name],
            paused: isPaused(c, name),
            pausedUntil: c.paused[name] ?? null,
            overrides: c.overrides[name] ?? {},
            spentUsd: await spentThisMonth(d, name),
            scorecard: { actions: mine.length, done: mine.filter((x) => x.status === "done").length, refused: mine.filter((x) => x.status === "refused").length, failed: mine.filter((x) => x.status === "failed").length, needsOwner: mine.filter((x) => x.status === "needs_owner").length },
          };
        }),
      ),
    };
  });

  app.get("/api/admin/v2/agents/actions", async (req) => {
    const q = z.object({ agent: z.string().max(20).optional(), take: z.coerce.number().int().min(1).max(500).default(100) }).parse(req.query);
    const rows = await db().agentAction.findMany({ where: q.agent ? { agent: q.agent } : {}, orderBy: { createdAt: "desc" }, take: q.take });
    const undone = new Set(rows.filter((r) => r.undoOf !== null).map((r) => String(r.undoOf)));
    return { actions: rows.map((r) => ({ ...r, id: String(r.id), undoOf: r.undoOf === null ? null : String(r.undoOf), undone: undone.has(String(r.id)) })) };
  });

  app.post("/api/admin/v2/agents/actions/:id/undo", { preHandler: requireRecentSignIn }, async (req) => {
    const { id } = z.object({ id: z.string().regex(/^\d+$/) }).parse(req.params);
    const r = await undoAction(db(), BigInt(id), { agent: "PILOT", onBehalfOf: `${owner(req)} in Mission control` });
    if (!r.ok) throw new HttpError(400, "cannot_undo", r.message);
    return r;
  });

  app.put("/api/admin/v2/agents/:name/pause", async (req) => {
    const name = agentParam(req);
    const b = z.object({ paused: z.boolean(), until: z.string().datetime({ offset: true }).nullable().optional() }).parse(req.body);
    const d = db();
    await setControl(d, { kind: "owner", who: owner(req) }, (c) => {
      if (b.paused) c.paused[name] = b.until ?? null;
      else delete c.paused[name];
      return c;
    }, "pause");
    await d.auditLog.create({ data: { actor: owner(req), action: b.paused ? "agent.pause" : "agent.resume", target: name, reason: b.until ?? null } });
    if (!b.paused) await resolvePauseNotes(d, name);
    return { ok: true };
  });

  /** Global kill switch: every agent stops acting (reads still work). Type STOP AGENTS or START AGENTS. */
  app.post("/api/admin/v2/agents/kill-switch", { preHandler: requireRecentSignIn }, async (req) => {
    const b = z.object({ on: z.boolean(), confirm: z.string() }).parse(req.body);
    const want = b.on ? "STOP AGENTS" : "START AGENTS";
    if (b.confirm !== want) throw new HttpError(400, "type_to_confirm", `Type ${want} to confirm.`);
    const d = db();
    await setControl(d, { kind: "owner", who: owner(req) }, (c) => ({ ...c, killed: b.on }), "kill");
    await d.auditLog.create({ data: { actor: owner(req), action: b.on ? "agents.kill" : "agents.start", target: null, reason: null } });
    return { ok: true, killed: b.on };
  });

  /** Permissions: only the owner, with the agent's name typed. */
  app.put("/api/admin/v2/agents/:name/permissions", { preHandler: requireRecentSignIn }, async (req) => {
    const name = agentParam(req);
    const b = z.object({ action: z.string().min(3).max(60), allowed: z.boolean().optional(), level: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(), reset: z.boolean().optional(), confirm: z.string() }).parse(req.body);
    if (b.confirm !== name) throw new HttpError(400, "type_to_confirm", `Type ${name} to confirm.`);
    if (!AGENTS[name].tools[b.action]) throw new HttpError(400, "unknown_action", `${b.action} is not one of ${name}'s tools.`);
    const d = db();
    const before = (await getControl(d)).overrides[name]?.[b.action] ?? null;
    await setControl(d, { kind: "owner", who: owner(req) }, (c) => {
      const m = { ...c.overrides[name] };
      if (b.reset) delete m[b.action];
      else m[b.action] = { ...(b.allowed !== undefined ? { allowed: b.allowed } : {}), ...(b.level ? { level: b.level } : {}) };
      return { ...c, overrides: { ...c.overrides, [name]: m } };
    }, "permissions");
    await d.auditLog.create({ data: { actor: owner(req), action: "agent.permissions", target: `${name}:${b.action}`, reason: JSON.stringify({ before, after: b.reset ? null : { allowed: b.allowed, level: b.level } }) } });
    return { ok: true };
  });
}

function agentParam(req: FastifyRequest): AgentName {
  const { name } = req.params as { name: string };
  const n = name.toUpperCase();
  if (!isAgentName(n)) throw new HttpError(404, "agent_not_found");
  return n;
}
