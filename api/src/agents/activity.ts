// Agent actions as plain sentences for Mission control's activity feed ("SCOUT published a NAFDAC
// alert and told 41 families"). No ids: a sentence says what happened, the details stay behind
// "details" in the page.

const VERBS: Record<string, string> = {
  "alerts.auto_approve": "published a NAFDAC alert",
  "alerts.retract": "retracted an alert",
  "alerts.auto_skip": "skipped an alert that was not for Nigeria",
  "alerts.to_approvals": "sent an alert to Approvals",
  "greenbook.sync": "synced the Greenbook",
  "leaflets.index": "indexed leaflets for Ask Kabinet",
  "safety.run": "ran the nightly safety self-test",
  "support.reply": "answered a support message",
  "support.handoff": "passed a support message on",
  "restrict.temporary": "paused something on one account for a day",
  "appeal.decide": "decided an appeal",
  "ban.propose": "proposed a permanent ban",
  "care.remind": "sent reminders",
  "ops.warn": "warned you",
  "ops.restart": "restarted a stuck app",
  "privacy.delete": "carried out a deletion",
  "report.weekly": "sent the weekly report",
  "broadcast.send": "sent a broadcast",
  "broadcast.draft": "drafted a broadcast",
  "billing.reconcile": "checked payments against Play",
  "billing.warn": "warned you about payments",
  "agents.pause": "paused or resumed an agent",
  "agents.run": "asked an agent to run",
  "agents.undo": "undid an action",
  "agents.permissions": "changed an agent's permissions",
  "flags.set": "changed a feature flag",
  "flags.paywall_self": "changed the paywall for your account",
  "release.approve": "recorded a release approval",
  "health.reveal": "showed health details after you gave a reason",
};

/** Sentences from the "summary" style results, with anything that looks like an id removed. */
const clean = (s: string | null) =>
  (s ?? "")
    .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27}\b/gi, "")
    .replace(/#\d+/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();

export function sentence(r: { agent: string; action: string; status: string; result: string | null; reason: string; onBehalfOf: string | null }): string {
  const verb = VERBS[r.action] ?? (r.action.startsWith("read.") ? "answered a question" : r.action.replace(/[._]/g, " "));
  const who = r.onBehalfOf ? `${r.agent} (for you)` : r.agent;
  if (r.status === "refused") return `${who} was stopped before it ${verb.replace(/^(\w+)/, "$1")}: ${clean(r.reason)}.`;
  if (r.status === "needs_owner") return `${who} needs you to approve: ${verb}.`;
  if (r.status === "failed") return `${who} tried but failed: ${verb}.`;
  const detail = clean(r.result);
  return `${who} ${verb}${detail && detail !== r.action ? ` (${detail})` : ""}.`;
}
