import * as df from "durable-functions";
import type { OrchestrationContext, OrchestrationHandler } from "durable-functions";
import { db } from "../../../api/src/lib/db.js";
import { sendApprovalEmail } from "../../../api/src/lib/approvals.js";
import { decide } from "../../../api/src/lib/approvalEffects.js";

// One orchestration per approval: wait for the owner's decision (raised by the API after the
// signed, Entra-confirmed POST), remind at the halfway point, and apply the safe default at the deadline.

export const APPROVAL_ORCHESTRATION = "approvalWait";

const orchestrator: OrchestrationHandler = function* (context: OrchestrationContext) {
  const input = context.df.getInput() as { approvalId: string; remindAt: string; deadline: string };
  const decision = context.df.waitForExternalEvent("decision");
  const remindAt = new Date(input.remindAt);
  if (remindAt > context.df.currentUtcDateTime) {
    const reminder = context.df.createTimer(remindAt);
    const first = yield context.df.Task.any([decision, reminder]);
    if (first === decision) {
      reminder.cancel();
      return "decided";
    }
    yield context.df.callActivity("approvalRemind", input.approvalId);
  }
  const deadline = context.df.createTimer(new Date(input.deadline));
  const winner = yield context.df.Task.any([decision, deadline]);
  if (winner === decision) {
    deadline.cancel();
    return "decided";
  }
  return yield context.df.callActivity("approvalDefault", input.approvalId);
};

export function registerApprovalFlow(): void {
  df.app.orchestration(APPROVAL_ORCHESTRATION, orchestrator);

  df.app.activity("approvalRemind", {
    handler: async (approvalId: string) => {
      const d = db();
      const a = await d.approval.findUnique({ where: { id: approvalId } });
      if (!a || a.status !== "pending" || a.remindedAt) return "skipped";
      // Silent approvals (old alert backlog) never send emails.
      if (!a.emailSentAt) return "silent";
      await sendApprovalEmail(d, approvalId, true, a.kind === "alert_retract");
      return "reminded";
    },
  });

  df.app.activity("approvalDefault", {
    handler: async (approvalId: string) => {
      const d = db();
      const a = await d.approval.findUnique({ where: { id: approvalId } });
      if (!a || a.status !== "pending") return "already decided";
      const r = await decide(d, approvalId, a.safeDefault === "approve" ? "defaulted_approve" : "defaulted_reject", "agent:deadline");
      return r.effect;
    },
  });

  // The API calls this (function key) after a confirmed decision so the waiting orchestration ends.
  df.app.client.http("approval-event", {
    route: "approval-event",
    authLevel: "function",
    methods: ["POST"],
    handler: async (req, client) => {
      const body = (await req.json()) as { approvalId: string };
      try {
        await client.raiseEvent(`approval-${body.approvalId}`, "decision", { at: new Date().toISOString() });
      } catch {
        // Orchestration already finished (for example the deadline passed). Nothing to do.
      }
      return { status: 202, jsonBody: { ok: true } };
    },
  });
}

/** Starts the wait for every pending approval that has no orchestration yet. */
export async function startPendingApprovals(client: df.DurableClient): Promise<number> {
  const d = db();
  const pending = await d.approval.findMany({ where: { status: "pending", instanceId: null } });
  for (const a of pending) {
    const instanceId = `approval-${a.id}`;
    await client.startNew(APPROVAL_ORCHESTRATION, { instanceId, input: { approvalId: a.id, remindAt: (a.remindAt ?? a.deadline).toISOString(), deadline: a.deadline.toISOString() } });
    await d.approval.update({ where: { id: a.id }, data: { instanceId } });
  }
  return pending.length;
}
