import { createHmac, randomBytes } from "node:crypto";
import { publishLive } from "./live.js";
import { getSecret } from "./azure.js";
import { env } from "./config.js";
import { safeEqual } from "./crypto.js";
import type { Db } from "./db.js";
import { js, pj } from "./json.js";
import { emailHtml, mail, OWNER_EMAIL } from "./mailer.js";
import { setOwnerItemFiler } from "../agents/policy.js";
import { OWNER_DEFAULT_DAYS } from "../agents/registry.js";

// Critical decisions go to the owner by email. The email links to /approve/{token}. That page needs
// Microsoft Entra sign-in and acts only on a POST from its Confirm button, so mail scanners that
// pre-fetch links cannot approve anything. Tokens are signed, single-use and expire in 72 hours.

export const APPROVAL_TTL_MS = 72 * 60 * 60 * 1000;

export type ApprovalKind = "alert_approve" | "alert_retract" | "output_report" | "broadcast" | "greenbook_unfreeze" | "safety_rule_change" | "legal_request";
/** One extracted field, the exact sentence it came from, and why it may be wrong (if it may be). */
export type Evidence = { label: string; value: string; source?: string | null; uncertain?: string | null };

export type NewApproval = {
  kind: ApprovalKind;
  title: string;
  summary: string;
  evidence: Evidence[];
  /** Optional admin link that opens a pre-filled edit form. */
  editPath?: string;
  onApprove: string;
  onReject: string;
  /** What happens if nobody answers by the deadline. */
  safeDefault: "approve" | "reject";
  refType?: string;
  refId?: string;
  /** One email per decision: a second request with the same key returns the first approval. */
  dedupeKey: string;
  ttlMs?: number;
  remindAfterMs?: number;
  fyi?: boolean;
  /** Emailed at once. Otherwise the item waits for the Monday digest (Approve all / Review). */
  urgent?: boolean;
};

/** No kind emails the owner on its own: agents clear every queue with a second agent checking, and
 * the two owner kinds wait quietly in Approvals and the Monday report (4 Dec 2026). */
export const URGENT_KINDS = new Set<string>();

async function key(): Promise<string> {
  return getSecret("approval-signing-key", 60 * 60 * 1000);
}

export async function signToken(id: string, nonce: string, exp: number): Promise<string> {
  const sig = createHmac("sha256", await key()).update(`${id}.${exp}.${nonce}`).digest("base64url");
  return `${Buffer.from(id).toString("base64url")}.${exp.toString(36)}.${sig}`;
}

export async function readToken(d: Db, token: string) {
  const [idB, expB, sig] = token.split(".");
  if (!idB || !expB || !sig) return { ok: false as const, reason: "malformed" };
  const id = Buffer.from(idB, "base64url").toString();
  const exp = parseInt(expB, 36);
  const a = await d.approval.findUnique({ where: { id } });
  if (!a) return { ok: false as const, reason: "unknown" };
  const expected = createHmac("sha256", await key()).update(`${id}.${exp}.${a.tokenNonce}`).digest("base64url");
  if (!safeEqual(expected, sig)) return { ok: false as const, reason: "bad_signature" };
  if (Date.now() > exp) return { ok: false as const, reason: "expired", approval: a };
  if (a.status !== "pending") return { ok: false as const, reason: "already_decided", approval: a };
  return { ok: true as const, approval: a };
}

export function approvalView(a: { id: string; kind: string; title: string; summary: string; evidence: string; onApprove: string; onReject: string; safeDefault: string; deadline: Date; status: string; createdAt: Date; decidedAt: Date | null; decidedBy: string | null }) {
  const raw = pj<{ items: Evidence[]; editPath?: string } | Evidence[]>(a.evidence, []);
  const ev = Array.isArray(raw) ? { items: raw } : raw;
  return { ...a, evidence: ev.items, editPath: ev.editPath ?? null };
}

/** The sentence in `text` that contains `value` (spacing and dash differences ignored). */
export function sourceSentence(text: string, value: string): string | null {
  if (!value) return null;
  const norm = (x: string) => x.toUpperCase().replace(/[\u2013\u2014]/g, "-").replace(/\s+/g, " ");
  const escaped = norm(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/-/g, "\\s*[-/ ]?\\s*");
  const rx = new RegExp(escaped);
  const parts = text.split(/(?<=[.!?])\s+|\n+/);
  for (const part of parts) if (rx.test(norm(part))) return part.replace(/\s*\|\s*/g, " | ").trim().slice(0, 300);
  return null;
}

/** Creates the approval and sends exactly one email. Returns the existing one for a repeated dedupeKey. */
export async function requestApproval(d: Db, n: NewApproval & { silent?: boolean }) {
  const existing = await d.approval.findUnique({ where: { dedupeKey: n.dedupeKey } });
  if (existing) return { approval: existing, created: false };
  const now = Date.now();
  const deadline = new Date(now + (n.ttlMs ?? APPROVAL_TTL_MS));
  const approval = await d.approval.create({
    data: {
      kind: n.kind,
      title: n.title.slice(0, 300),
      summary: n.summary.slice(0, 2000),
      evidence: js({ items: n.evidence, editPath: n.editPath }),
      onApprove: n.onApprove,
      onReject: n.onReject,
      safeDefault: n.safeDefault,
      refType: n.refType ?? null,
      refId: n.refId ?? null,
      dedupeKey: n.dedupeKey,
      tokenNonce: randomBytes(16).toString("hex"),
      deadline,
      remindAt: n.remindAfterMs ? new Date(now + n.remindAfterMs) : new Date(now + (n.ttlMs ?? APPROVAL_TTL_MS) / 2),
    },
  });
  if (!n.silent && (n.urgent ?? URGENT_KINDS.has(n.kind))) await sendApprovalEmail(d, approval.id, false, n.fyi);
  publishLive({ type: "approval", status: "pending" });
  return { approval, created: true };
}

export async function sendApprovalEmail(d: Db, id: string, reminder: boolean, fyi = false): Promise<void> {
  const a = await d.approval.findUniqueOrThrow({ where: { id } });
  const view = approvalView(a);
  const token = await signToken(a.id, a.tokenNonce, a.deadline.getTime());
  const base = `${env.publicBaseUrl}/approve/${token}`;
  const deadline = a.deadline.toISOString().replace("T", " ").slice(0, 16) + " UTC";
  const def = a.safeDefault === "approve" ? a.onApprove : a.onReject;
  const subject = `${reminder ? "Reminder: " : ""}${fyi ? "FYI" : "Decision needed"}: ${a.title}`.slice(0, 200);
  const edit = view.editPath ? `${env.publicBaseUrl}${view.editPath}` : null;
  const buttons = fyi
    ? [{ label: "Retract", href: `${base}?d=approve`, tone: "red" as const }, ...(edit ? [{ label: "Edit", href: edit, tone: "plain" as const }] : [])]
    : [
        { label: "Approve", href: `${base}?d=approve`, tone: "green" as const },
        { label: "Reject", href: `${base}?d=reject`, tone: "plain" as const },
        ...(edit ? [{ label: "Edit (optional)", href: edit, tone: "plain" as const }] : []),
      ];
  const lines: string[] = [a.title, "", a.summary, ""];
  for (const e of view.evidence) {
    lines.push(`${e.label}: ${e.value || "(none)"}${e.uncertain ? `  [CHECK THIS: ${e.uncertain}]` : ""}`);
    if (e.source) lines.push(`  From the notice: "${e.source}"`);
  }
  lines.push(
    "",
    `${fyi ? "Retract" : "Approve"}: ${a.onApprove}`,
    `${fyi ? "Do nothing" : "Reject"}: ${a.onReject}`,
    `Deadline: ${deadline}. If there is no answer by then: ${def}`,
    "",
    `${fyi ? "Retract" : "Approve"}: ${base}?d=approve`,
  );
  if (!fyi) lines.push(`Reject: ${base}?d=reject`);
  if (edit) lines.push(`Edit (optional): ${edit}`);
  lines.push("", "The link opens a page that asks you to sign in with Microsoft and press Confirm. Opening a link alone changes nothing, and you never need to type anything.");
  const html = emailHtml({
    heading: a.title,
    intro: a.summary,
    evidence: view.evidence,
    rows: [[fyi ? "If you retract" : "If you approve", a.onApprove], [fyi ? "If you do nothing" : "If you reject", a.onReject], ["Deadline", `${deadline}. With no answer: ${def}`]],
    buttons,
    paragraphs: ["The buttons open a page that asks you to sign in with Microsoft and press Confirm. Opening a link alone changes nothing, and you never need to type anything."],
  });
  await mail().send({ to: OWNER_EMAIL, subject, text: lines.join("\n"), html });
  await d.approval.update({ where: { id }, data: reminder ? { remindedAt: new Date() } : { emailSentAt: new Date() } });
}

/** Records a decision once. Returns false if it was already decided. */
export async function recordDecision(d: Db, id: string, decision: "approved" | "rejected" | "defaulted_approve" | "defaulted_reject", by: string, note?: string): Promise<boolean> {
  const r = await d.approval.updateMany({ where: { id, status: "pending" }, data: { status: decision, decidedAt: new Date(), decidedBy: by, decisionNote: note ?? null } });
  return r.count === 1;
}

// A level 3 agent action (a safety rule change or a legal or regulator request) is filed here. It is
// never applied automatically and never blocks: with no answer in 14 days the safe default applies
// (the current rule stays; no data is shared) and the item closes itself.
const OWNER_ITEM_TEXT = {
  safety_rule_change: { title: "Safety rule change proposed", onApprove: "Apply the rule change through the usual tests and release.", onReject: "Keep the current rule." },
  legal_request: { title: "Legal or regulator data request", onApprove: "Answer the request as described. VAULT prepares exactly what was asked for, nothing more.", onReject: "Share no data. The request is recorded and closed." },
} as const;
setOwnerItemFiler(async (d, i) => {
  const t = OWNER_ITEM_TEXT[i.kind];
  await requestApproval(d, {
    kind: i.kind,
    title: `${t.title} (from ${i.agent})`,
    summary: `${i.reason}. Nothing waits on this. With no answer in ${OWNER_DEFAULT_DAYS} days: ${t.onReject}`,
    evidence: [{ label: "What", value: i.input.slice(0, 500) }, { label: "Agent action", value: `#${i.actionId} ${i.agent} ${i.action}` }],
    onApprove: t.onApprove,
    onReject: t.onReject,
    safeDefault: "reject",
    refType: "agent_action",
    refId: String(i.actionId),
    dedupeKey: `${i.kind}:${i.agent}:${i.input.slice(0, 120)}`,
    ttlMs: OWNER_DEFAULT_DAYS * 86_400_000,
    remindAfterMs: 7 * 86_400_000,
    silent: true,
  });
});
