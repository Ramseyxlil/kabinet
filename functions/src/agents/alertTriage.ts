import type { Db } from "../../../api/src/lib/db.js";
import { agentRun } from "../../../api/src/lib/agents.js";
import { approveAlert, triageAlert } from "../../../api/src/lib/alertActions.js";
import { requestApproval, sourceSentence, type Evidence, type NewApproval } from "../../../api/src/lib/approvals.js";
import { pj } from "../../../api/src/lib/json.js";
import { normalizeNrn } from "../../../api/src/lib/nrn.js";
import { act, authorize } from "../../../api/src/agents/policy.js";
import { alertMakerChecker, type Reread } from "../../../api/src/agents/checker.js";
import { extractAlert, fetchPost, type AlertExtraction } from "../../../api/src/lib/alerts.js";
import { modelClient } from "../../../api/src/lib/model.js";
import "../../../api/src/agents/core.js";

type ExtractionLike = { confidence?: number; products?: { name: string; nrn: string | null; batches: string[]; manufacturer: string | null }[] };

/** Every extracted field next to the sentence it came from, with a reason when it may be wrong. */
export function alertEvidence(a: { title: string; bodyText: string; alertType: string; sourceUrl: string; publishedAt: Date; nrns: string; batches: string; extracted: string | null }, inGreenbook: (nrn: string) => boolean): Evidence[] {
  const text = `${a.title}
${a.bodyText}`;
  const ex = pj<ExtractionLike>(a.extracted, {});
  const items: Evidence[] = [];
  const falsified = /falsified|fake|counterfeit/i;
  for (const p of ex.products ?? []) {
    const src = sourceSentence(text, p.name);
    items.push({ label: "Product", value: p.name, source: src, uncertain: src ? null : "This name does not appear word for word in the notice." });
    if (p.manufacturer) {
      const m = sourceSentence(text, p.manufacturer);
      items.push({ label: "Manufacturer", value: p.manufacturer, source: m, uncertain: m ? null : "Not found word for word in the notice." });
    }
  }
  for (const n of pj<string[]>(a.nrns, [])) {
    const src = sourceSentence(text, n);
    let uncertain: string | null = null;
    if (!src) uncertain = "This NAFDAC number does not appear word for word in the notice.";
    else if (!inGreenbook(normalizeNrn(n) ?? n) && !falsified.test(src)) uncertain = "Not in the Greenbook, and the sentence does not call it fake or falsified.";
    items.push({ label: "NAFDAC number", value: n, source: src, uncertain });
  }
  if (!pj<string[]>(a.nrns, []).length) items.push({ label: "NAFDAC number", value: "", source: null, uncertain: "No NAFDAC number was found, so no pack can be matched." });
  for (const b of pj<string[]>(a.batches, [])) {
    const src = sourceSentence(text, b);
    items.push({ label: "Batch", value: b, source: src, uncertain: src ? null : "This batch does not appear word for word in the notice." });
  }
  items.push({ label: "Alert type", value: a.alertType, source: a.title, uncertain: a.alertType === "other" ? "The type could not be classified." : null });
  const conf = ex.confidence ?? null;
  items.push({ label: "Reading confidence", value: conf === null ? "not given" : conf.toFixed(2), source: null, uncertain: conf !== null && conf < 0.85 ? "Below 0.85, so the numbers above deserve a second look." : null });
  items.push({ label: "Published", value: a.publishedAt.toISOString().slice(0, 10), source: null });
  items.push({ label: "Source", value: a.sourceUrl, source: null });
  return items;
}

/**
 * Alert triage agent. Code rules decide:
 *   auto-approve: official source, qualifying type, exact NRN in the text, NRN in the Greenbook or named as falsified, high confidence
 *   auto-skip:    not a medicine, or foreign only (logged, no email)
 *   otherwise:    one approval email; safe default is to notify nobody.
 * Alerts that existed before the agent started (`backlog`) never trigger one email each:
 * they get silent approvals listed in admin and one summary email.
 */
/** CORE's independent read: the live page fetched again and read again. */
export const liveReread = (a: { wpId: number | null }): Reread => async () => {
  if (!a.wpId) throw new Error("no live page id");
  return (await extractAlert(modelClient(), await fetchPost(a.wpId))).data;
};

export type TriageOpts = { backlog?: boolean; requested?: (a: NewApproval) => void; reread?: (a: { wpId: number | null; bodyText: string }) => Reread };

export async function triageAlerts(d: Db, alertIds: string[], opts: TriageOpts = {}): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  const inc = (k: string) => (counts[k] = (counts[k] ?? 0) + 1);
  const silent: string[] = [];
  // SCOUT paused or all agents stopped: leave the alerts untriaged; the next run picks them up.
  const may = await authorize(d, "SCOUT", "alerts.to_approvals");
  if (!may.allowed) return { paused: alertIds.length };
  for (const id of alertIds) {
    const a = await d.alert.findUnique({ where: { id } });
    if (!a || a.triageDecision) continue;
    const nrns = pj<string[]>(a.nrns, []);
    const greenbook = new Set((await d.product.findMany({ where: { nrn: { in: nrns.map((n) => normalizeNrn(n) ?? n) } }, select: { nrn: true } })).map((p) => p.nrn));
    const extracted = pj<ExtractionLike & Partial<AlertExtraction>>(a.extracted, {});
    const products = (extracted.products ?? []).map((p) => ({ name: p.name, batches: p.batches ?? [] }));
    const names = products.map((p) => p.name).filter(Boolean);
    const firstWords = [...new Set(names.map((n) => n.toLowerCase().split(/\s+/)[0]!).filter((w) => w.length >= 4))];
    const known = firstWords.length ? (await d.product.findMany({ where: { OR: firstWords.map((w) => ({ nameNorm: { startsWith: w } })) }, select: { nameNorm: true }, take: 200 })).map((p) => p.nameNorm) : [];
    const nameInGreenbook = (n: string) => known.some((k) => k.startsWith(n.toLowerCase().split(/\s+/)[0]!));
    const t0 = triageAlert({ sourceUrl: a.sourceUrl, title: a.title, bodyText: a.bodyText, alertType: a.alertType, isMedicine: a.isMedicine, productCategory: a.productCategory, concernsNigeria: a.concernsNigeria, nrns, modelConfidence: extracted.confidence ?? null, products, batches: pj<string[]>(a.batches, []) }, (n) => greenbook.has(n), nameInGreenbook);
    // Evidence confidence: the share of extracted fields found word for word on NAFDAC's page.
    const fieldsTotal = names.length + nrns.length + new Set(products.flatMap((p) => p.batches)).size;
    const fieldsUnclear = (t0.unclear ?? []).filter((u) => ["Product name", "NAFDAC number", "Batch"].includes(u.field) && u.value).length;
    const evidence = fieldsTotal ? Math.max(0, (fieldsTotal - fieldsUnclear) / fieldsTotal) : 0;
    let t = { ...t0, confidence: evidence };
    let approved: { newMatches: number; notified: number } | null = null;
    if (t0.decision === "auto_approve") {
      // Maker-checker: CORE re-reads the live page on its own; only an agreed alert is published.
      const reread = (opts.reread ?? liveReread)({ wpId: a.wpId, bodyText: a.bodyText });
      // SCOUT's type after reading NAFDAC's title ("other" can become "recall").
      const makerType = (t0.type ?? a.alertType) as AlertExtraction["alertType"];
      const mc = await alertMakerChecker({ alertType: makerType, products: extracted.products ?? [] }, reread);
      // A fresh read from the retry must pass the same evidence checks against the page before it is used.
      const freshCheck = mc.agree && mc.fresh
        ? triageAlert({ sourceUrl: a.sourceUrl, title: a.title, bodyText: a.bodyText, alertType: mc.fresh.alertType, isMedicine: a.isMedicine, productCategory: a.productCategory, concernsNigeria: a.concernsNigeria, nrns: [...new Set(mc.fresh.products.map((p) => normalizeNrn(p.nrn)).filter((n): n is string => !!n))], modelConfidence: null, products: mc.fresh.products.map((p) => ({ name: p.name, batches: p.batches ?? [] })) }, (n) => greenbook.has(n), nameInGreenbook)
        : null;
      if (freshCheck && freshCheck.decision !== "auto_approve") {
        t = { ...t, decision: "needs_approval", reasons: freshCheck.reasons, unclear: freshCheck.unclear };
      } else if (!mc.agree) {
        t = { ...t, decision: "needs_approval", reasons: mc.conflicts.map((u) => `${u.field}${u.value ? ` ${u.value}` : ""}: ${u.why}`), unclear: mc.conflicts };
      } else {
        // Publishing is level 2: CORE's rules (rate and health) must agree too. Undo retracts the alert.
        const r = await act(d, { agent: "SCOUT", action: opts.backlog ? "alerts.backlog_approve" : "alerts.auto_approve", input: `alert ${a.id}`, reason: `${t0.reasons.join("; ")}; CORE re-read the page and agreed (${mc.attempts} read${mc.attempts > 1 ? "s" : ""})`.slice(0, 900) }, async () => {
          // Publish what both agreed on: the fresh read from the retry, when there was one.
          const agreed = mc.fresh ?? { alertType: makerType, products: extracted.products ?? [] };
          const { realBatches } = await import("../../../api/src/lib/alertActions.js");
          // A notice is stored as "notice", so only notices SCOUT published this way are amber-only.
          await d.alert.update({ where: { id: a.id }, data: { alertType: agreed.alertType === "other" ? "notice" : agreed.alertType, ...(mc.fresh ? { products: JSON.stringify(agreed.products), nrns: JSON.stringify([...new Set(agreed.products.map((p) => normalizeNrn(p.nrn)).filter(Boolean))]), batches: JSON.stringify(realBatches(agreed.products.flatMap((p) => p.batches ?? []))) } : {}) } });
          const out = await approveAlert(d, a.id, "agent:SCOUT, checked by CORE");
          return { result: out, summary: `published "${a.title.slice(0, 80)}"; ${out.newMatches} packs matched, ${out.notified} households told`, undo: { kind: "alert_approve", alertId: a.id } };
        });
        if (r.status === "done") approved = r.result;
        else t = { ...t, decision: "needs_approval", reasons: [...t0.reasons, `not published automatically: ${r.reason}`] };
      }
    }

    await agentRun(d, "alert-triage", opts.backlog ? "backlog" : "alerts-poll", { alertId: a.id, title: a.title, nrns, alertType: a.alertType, modelConfidence: extracted.confidence ?? null, evidence }, async () => {
      await d.alert.update({ where: { id: a.id }, data: { triageDecision: t.decision, triageReason: t.reasons.join("; ").slice(0, 1000), confidence: t.confidence } });
      if (t.decision === "auto_skip") {
        if (a.status !== "skipped") await d.alert.update({ where: { id: a.id }, data: { status: "skipped", skipReason: t.reasons.join("; ") } });
        inc("auto_skip");
        return { decision: "auto_skip", reason: t.reasons.join("; "), confidence: t.confidence, refId: a.id };
      }
      if (t.decision === "auto_approve") {
        const r = approved!;
        const fyi: NewApproval = {
          kind: "alert_retract",
          title: `Auto-approved NAFDAC alert: ${a.title}`.slice(0, 280),
          summary: `The alert met every auto-approval rule, so it was approved. ${r.newMatches} packs matched and ${r.notified} households were told. You only need to act if this was wrong.`,
          evidence: alertEvidence(a, (n) => greenbook.has(n)),
          editPath: `/admin/#alerts?edit=${a.id}`,
          onApprove: "Retract: mark the alert retracted, remove the red verdict from matched packs, and send affected users an update.",
          onReject: "Keep the alert. Nothing changes.",
          safeDefault: "reject",
          refType: "alert",
          refId: a.id,
          dedupeKey: `alert_retract:${a.id}`,
          fyi: true,
        };
        void fyi;
        inc("auto_approve");
        return { decision: "auto_approve", reason: t.reasons.join("; "), confidence: t.confidence, outcome: `${r.newMatches} matches, ${r.notified} notified`, refId: a.id };
      }
      const ask: NewApproval = {
        kind: "alert_approve",
        title: `Approve NAFDAC alert? ${a.title}`.slice(0, 280),
        summary: `This alert did not meet every auto-approval rule: ${t.reasons.join("; ")}.`,
        evidence: alertEvidence(a, (n) => greenbook.has(n)),
        editPath: `/admin/#alerts?edit=${a.id}`,
        onApprove: "Approve the alert, match it to packs, turn those packs red and notify the households at once.",
        onReject: "Reject the alert. Nobody is notified.",
        safeDefault: "reject",
        refType: "alert",
        refId: a.id,
        dedupeKey: `alert_approve:${a.id}`,
        remindAfterMs: 12 * 60 * 60 * 1000,
      };
      // Older alerts (backlog) get a silent approval listed in admin, not one email each.
      await requestApproval(d, { ...ask, silent: !!opts.backlog, ttlMs: opts.backlog ? 30 * 24 * 60 * 60 * 1000 : undefined });
      if (opts.backlog) silent.push(a.id);
      else opts.requested?.(ask);
      inc("needs_approval");
      return { decision: "needs_approval", reason: t.reasons.join("; "), confidence: t.confidence, refId: a.id };
    });
  }
  counts.silentBacklog = silent.length;
  return counts;
}

/**
 * Re-triages the alerts waiting in Approvals under the current rules (maker-checker included).
 * Those that pass are published and their approval closes as decided by SCOUT and CORE; the rest
 * stay, with the summary naming exactly which field is unclear.
 */
export async function retriageBacklog(d: Db, opts: TriageOpts = {}): Promise<{ checked: number; published: number; left: number }> {
  const { recordDecision } = await import("../../../api/src/lib/approvals.js");
  const pending = await d.approval.findMany({ where: { status: "pending", kind: "alert_approve" } });
  let published = 0;
  for (const ap of pending) {
    if (!ap.refId) continue;
    const alert = await d.alert.findUnique({ where: { id: ap.refId } });
    if (!alert || alert.status !== "pending_review") continue;
    await d.alert.update({ where: { id: alert.id }, data: { triageDecision: null } });
    await triageAlerts(d, [alert.id], { ...opts, backlog: true });
    const after = await d.alert.findUnique({ where: { id: alert.id } });
    if (after?.status === "approved") {
      await recordDecision(d, ap.id, "approved", "SCOUT, checked by CORE", "Re-triaged under the evidence rules");
      published++;
    } else if (after) {
      const reasons = (after.triageReason ?? "").split("; ").filter(Boolean);
      await d.approval.update({ where: { id: ap.id }, data: { summary: `SCOUT could not publish this on its own. Unclear: ${reasons.join("; ")}.`.slice(0, 2000) } });
    }
  }
  const left = await d.approval.count({ where: { status: "pending" } });
  return { checked: pending.length, published, left };
}

/**
 * Re-publishes alerts whose automatic approval was undone (PROBE's rollback), through the same
 * evidence checks and CORE's independent re-read. Used after the owner found the rollback was caused
 * by test traffic. Returns how many went out again and how many saved packs they matched.
 */
export async function republishUndone(d: Db, opts: TriageOpts = {}): Promise<{ found: number; published: number; matches: number; toOwner: number }> {
  const undone = await d.alert.findMany({ where: { status: "retracted", retractReason: { contains: "automatic approval was reversed" } }, select: { id: true } });
  for (const a of undone) await d.alert.update({ where: { id: a.id }, data: { status: "pending_review", triageDecision: null, retractedAt: null, retractReason: null } });
  await triageAlerts(d, undone.map((a) => a.id), { ...opts, backlog: true });
  const after = await d.alert.findMany({ where: { id: { in: undone.map((a) => a.id) } }, select: { id: true, status: true } });
  const published = after.filter((a) => a.status === "approved");
  const matches = await d.alertMatch.count({ where: { alertId: { in: published.map((a) => a.id) } } });
  return { found: undone.length, published: published.length, matches, toOwner: after.length - published.length };
}
