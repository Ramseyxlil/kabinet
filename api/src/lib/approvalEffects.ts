import type { Db } from "./db.js";
import { approveAlert, retractAlert } from "./alertActions.js";
import { recordDecision } from "./approvals.js";
import { setState } from "./agents.js";

export type Decision = "approved" | "rejected" | "defaulted_approve" | "defaulted_reject";

/**
 * Records a decision once and applies what the email promised. Safe to call twice: the second
 * call finds the approval already decided and does nothing.
 */
export async function decide(d: Db, approvalId: string, decision: Decision, by: string, note?: string): Promise<{ applied: boolean; effect: string }> {
  const first = await recordDecision(d, approvalId, decision, by, note);
  if (!first) return { applied: false, effect: "already decided" };
  const a = await d.approval.findUniqueOrThrow({ where: { id: approvalId } });
  const yes = decision === "approved" || decision === "defaulted_approve";
  let effect = "none";
  switch (a.kind) {
    case "alert_approve":
      if (yes && a.refId) {
        const r = await approveAlert(d, a.refId, by);
        effect = `alert approved, ${r.newMatches} new matches, ${r.notified} households notified`;
      } else if (a.refId) {
        await d.alert.update({ where: { id: a.refId }, data: { status: "rejected", reviewedBy: by, reviewedAt: new Date() } });
        effect = "alert rejected, nobody notified";
      }
      break;
    case "alert_retract":
      if (yes && a.refId) {
        const r = await retractAlert(d, a.refId, by, note ?? "Retracted by the owner");
        effect = `alert retracted, ${r.packs} packs updated`;
      } else effect = "alert kept";
      break;
    case "output_report":
      if (yes && a.refId) {
        const [productId, lang] = a.refId.split(":");
        await d.explainCache.updateMany({ where: { productId: Number(productId), lang }, data: { hidden: false, hiddenReason: null } });
        effect = "regenerated explanation published";
      } else effect = "explanation stays hidden";
      break;
    case "greenbook_unfreeze":
      if (yes) {
        await setState(d, "greenbook-frozen", null);
        effect = "Greenbook sync resumed";
      } else effect = "Greenbook sync stays frozen";
      break;
    case "safety_rule_change":
      effect = yes ? "rule change approved: it goes through the usual tests and release" : "safe default: the current rule stays";
      break;
    case "legal_request":
      effect = yes ? "approved: VAULT prepares exactly what was asked for" : "safe default: no data shared, request closed";
      break;
    case "broadcast":
      effect = yes ? "broadcast approved" : "broadcast cancelled";
      if (a.refId) await d.broadcast.update({ where: { id: a.refId }, data: { status: yes ? "approved" : "cancelled" } });
      break;
  }
  await d.auditLog.create({ data: { actor: by, action: `approval_${decision}`, target: `${a.kind}:${a.refId ?? ""}`, reason: effect } });
  return { applied: true, effect };
}
