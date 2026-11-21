import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { approvalView, readToken } from "../lib/approvals.js";
import { decide } from "../lib/approvalEffects.js";
import { db } from "../lib/db.js";
import { endApprovalWait } from "../lib/functionsClient.js";
import { pj } from "../lib/json.js";
import { HttpError, requireAdmin } from "../auth.js";
import { requireRecentSignIn } from "./controls.js";

/**
 * Approvals and the read-only Agents view. Every decision needs Microsoft Entra sign-in (admin allow
 * list) and a POST. Email links only open the confirmation page; they never decide anything.
 */
export async function agentRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAdmin);

  app.get("/api/approvals/token/:token", async (req) => {
    const { token } = req.params as { token: string };
    const r = await readToken(db(), token);
    if (!r.ok) {
      if (r.approval) return { valid: false, reason: r.reason, approval: approvalView(r.approval) };
      throw new HttpError(400, r.reason, "This link is not valid.");
    }
    return { valid: true, approval: approvalView(r.approval) };
  });

  const Decide = z.object({
    token: z.string().max(400).optional(),
    approvalId: z.string().uuid().optional(),
    decision: z.enum(["approve", "reject"]),
    note: z.string().max(500).optional(),
  });

  app.post("/api/approvals/decide", { preHandler: requireRecentSignIn }, async (req) => {
    const b = Decide.parse(req.body);
    const d = db();
    let id: string;
    if (b.token) {
      const r = await readToken(d, b.token);
      if (!r.ok) throw new HttpError(409, r.reason, r.reason === "already_decided" ? "This decision was already made." : r.reason === "expired" ? "This link has expired. The safe default was applied." : "This link is not valid.");
      id = r.approval.id;
    } else if (b.approvalId) {
      id = b.approvalId;
    } else throw new HttpError(400, "missing_target");
    const by = req.admin!.email ?? req.admin!.oid;
    const r = await decide(d, id, b.decision === "approve" ? "approved" : "rejected", by, b.note);
    if (!r.applied) throw new HttpError(409, "already_decided", "This decision was already made.");
    endApprovalWait(id);
    return { ok: true, effect: r.effect };
  });

  app.get("/api/admin/agents", async (req) => {
    const { agent } = z.object({ agent: z.string().max(40).optional() }).parse(req.query);
    const d = db();
    const [runs, pending, recent, counts] = await Promise.all([
      d.agentRun.findMany({ where: agent ? { agent } : {}, orderBy: { startedAt: "desc" }, take: 200 }),
      d.approval.findMany({ where: { status: "pending" }, orderBy: { createdAt: "desc" }, take: 200 }),
      d.approval.findMany({ where: { status: { not: "pending" } }, orderBy: { decidedAt: "desc" }, take: 50 }),
      d.agentRun.groupBy({ by: ["agent", "decision"], where: { startedAt: { gte: new Date(Date.now() - 7 * 86400_000) } }, _count: { _all: true } }),
    ]);
    return {
      runs: runs.map((r) => ({ ...r, inputs: pj(r.inputs, {}) })),
      pending: pending.map(approvalView),
      decided: recent.map(approvalView),
      week: counts.map((c) => ({ agent: c.agent, decision: c.decision, count: c._count._all })),
    };
  });
}
