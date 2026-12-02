import type { Db } from "./db.js";
import { js, pj } from "./json.js";
import { runAlertMatch } from "./match.js";
import { normalizeNrn } from "./nrn.js";
import { notifyHousehold } from "./notify.js";
import { sourceSentence } from "./approvals.js";
import type { Reason, Verdict } from "./verdict.js";

const order: Record<Verdict, number> = { red: 0, amber: 1, green: 2 };
export function worstVerdict(reasons: Reason[], fallback: Verdict = "green"): Verdict {
  let v: Verdict = fallback;
  for (const r of reasons) if (order[r.severity] < order[v]) v = r.severity;
  return v;
}

type Prior = { verdict: string; reasons: unknown[] };
type AlertReason = Reason & { alertId: string; prior?: Prior };

function alertReason(alertId: string, title: string, prior: Prior): AlertReason {
  return {
    code: "R3_NAFDAC_ALERT",
    severity: "red",
    alertId,
    // The pack's verdict and reasons from before this alert, restored exactly on retraction.
    prior,
    text: {
      en: `NAFDAC has issued an alert for this product (${title}). Stop using it. Talk to a pharmacist or doctor today.`,
      pcm: `NAFDAC don put alert for this product (${title}). Stop to use am. Talk to pharmacist or doctor today.`,
    },
  };
}

type State = { verdict: string; reasons: unknown[] };

/**
 * Removes inactive alerts from a pack's state. Each alert reason holds the full state from before
 * that alert, so peeling alerts off from the newest down restores the earlier verdict exactly.
 */
export function unwindAlerts(s: State, active: (alertId: string) => boolean): State {
  const top = s.reasons[0] as AlertReason | undefined;
  if (!top?.alertId) return s;
  const below = top.prior ? unwindAlerts({ verdict: top.prior.verdict, reasons: top.prior.reasons }, active) : { verdict: s.verdict, reasons: s.reasons.slice(1) };
  if (!active(top.alertId)) return below;
  return { verdict: "red", reasons: [{ ...top, prior: below }, ...below.reasons] };
}

/** Approves an alert, matches it to packs, turns those packs red and notifies each household (critical). */
export async function approveAlert(d: Db, alertId: string, by: string): Promise<{ newMatches: number; notified: number }> {
  const a = await d.alert.update({ where: { id: alertId }, data: { status: "approved", reviewedBy: by, reviewedAt: new Date(), retractedAt: null, retractReason: null } });
  const before = new Set((await d.alertMatch.findMany({ where: { alertId }, select: { packId: true } })).map((m) => m.packId));
  const r = await runAlertMatch(d, [alertId]);
  const matches = await d.alertMatch.findMany({ where: { alertId } });
  let notified = 0;
  for (const m of matches) {
    const pack = await d.pack.findUnique({ where: { id: m.packId } });
    if (!pack || pack.deletedAt) continue;
    const reasons = pj<(Reason & { alertId?: string })[]>(pack.verdictReasons, []);
    if (!reasons.some((x) => x.alertId === alertId)) {
      const next = [alertReason(alertId, a.title, { verdict: pack.verdict, reasons }), ...reasons];
      await d.pack.update({ where: { id: pack.id }, data: { verdict: "red", verdictReasons: js(next), verdictUpdatedAt: new Date() } });
    }
    if (before.has(m.packId)) continue;
    const res = await notifyHousehold(d, {
      householdId: m.householdId,
      type: "alert_match",
      priority: "critical",
      title: { en: `NAFDAC alert: ${pack.name}`, pcm: `NAFDAC alert: ${pack.name}` },
      body: {
        en: `NAFDAC has issued an alert that matches ${pack.name} in your cabinet. Stop using it and talk to a pharmacist or doctor today.`,
        pcm: `NAFDAC don put alert wey match ${pack.name} for your cabinet. Stop to use am and talk to pharmacist or doctor today.`,
      },
      deepLink: `kabinet://alert/${alertId}`,
      dedupeKey: `alert:${alertId}:pack:${pack.id}`,
    });
    if (res.notificationId) notified++;
    // Family Care: the family's caregivers hear about it too, where alerts are shared with them.
    const { carersFor } = await import("../services/family.js");
    const carers = await carersFor(d, pack.householdId, pack.personId, "alerts").catch(() => []);
    for (const hh of new Set(carers.map((c) => c.householdId).filter((h) => h !== m.householdId))) {
      const fm = carers.find((c) => c.householdId === hh)!;
      await notifyHousehold(d, {
        householdId: hh,
        type: "alert_match_family",
        priority: "critical",
        title: { en: `NAFDAC alert: ${pack.name}`, pcm: `NAFDAC alert: ${pack.name}` },
        body: {
          en: `NAFDAC has issued an alert that matches ${pack.name} in your family's cabinet. Check with them today.`,
          pcm: `NAFDAC don put alert wey match ${pack.name} for your family cabinet. Check with them today.`,
        },
        deepLink: `kabinet://family/${fm.familyId}`,
        dedupeKey: `alert:${alertId}:pack:${pack.id}:family:${hh}`,
      }).catch(() => undefined);
    }
  }
  return { newMatches: r.newMatches, notified };
}

/** Retracts an alert: removes the red verdict it caused and tells each affected household. */
export async function retractAlert(d: Db, alertId: string, by: string, reason: string): Promise<{ packs: number }> {
  await d.alert.update({ where: { id: alertId }, data: { status: "retracted", retractedAt: new Date(), retractReason: reason.slice(0, 500), reviewedBy: by, reviewedAt: new Date() } });
  const matches = await d.alertMatch.findMany({ where: { alertId } });
  let packs = 0;
  for (const m of matches) {
    const pack = await d.pack.findUnique({ where: { id: m.packId } });
    if (!pack) continue;
    const all = pj<AlertReason[]>(pack.verdictReasons, []);
    const ids = all.map((x) => x.alertId).filter((x): x is string => !!x && x !== alertId);
    const live = new Set((await d.alert.findMany({ where: { id: { in: ids }, status: "approved" }, select: { id: true } })).map((x) => x.id));
    const restored = unwindAlerts({ verdict: pack.verdict, reasons: all }, (id) => id !== alertId && live.has(id));
    const verdict = restored.verdict;
    const reasons = restored.reasons;
    await d.pack.update({ where: { id: pack.id }, data: { verdict, verdictReasons: js(reasons), verdictUpdatedAt: new Date() } });
    packs++;
    if (pack.deletedAt) continue;
    await notifyHousehold(d, {
      householdId: m.householdId,
      type: "alert_retracted",
      priority: "critical",
      title: { en: `Update: ${pack.name}`, pcm: `Update: ${pack.name}` },
      body: { en: `Update: the NAFDAC alert we told you about no longer applies to your ${pack.name}.`, pcm: `Update: the NAFDAC alert wey we tell you no concern your ${pack.name} again.` },
      deepLink: `kabinet://pack/${pack.id}`,
      dedupeKey: `retract:${alertId}:pack:${pack.id}`,
    });
  }
  await d.alertMatch.deleteMany({ where: { alertId } });
  return { packs };
}

export type TriageInput = {
  sourceUrl: string;
  title: string;
  bodyText: string;
  alertType: string;
  isMedicine: boolean;
  /** food, infant_formula, cosmetic or herbal: reviewed by a person, never auto-approved. */
  productCategory?: string | null;
  concernsNigeria: boolean;
  nrns: string[];
  modelConfidence: number | null;
};
export type TriageResult = { decision: "auto_approve" | "auto_skip" | "needs_approval"; reasons: string[]; confidence: number };

const QUALIFYING = new Set(["counterfeit", "recall", "unregistered"]);

/** Code rules decide. The model only extracted the fields that come in here. */
export function triageAlert(a: TriageInput, nrnInGreenbook: (nrn: string) => boolean): TriageResult {
  const reasons: string[] = [];
  if (!a.isMedicine) {
    // Home products (food, infant formula, cosmetics, herbal) always go to a person; anything else is skipped.
    if (["food", "infant_formula", "cosmetic", "herbal"].includes(a.productCategory ?? "")) return { decision: "needs_approval", reasons: [`Home product (${a.productCategory}): reviewed by a person`], confidence: 1 };
    return { decision: "auto_skip", reasons: ["Not a medicine or home product"], confidence: 1 };
  }
  if (!a.concernsNigeria) return { decision: "auto_skip", reasons: ["Foreign only"], confidence: 1 };

  let host = "";
  try {
    host = new URL(a.sourceUrl).host;
  } catch {
    /* invalid */
  }
  const okSource = host === "nafdac.gov.ng" || host === "www.nafdac.gov.ng";
  if (!okSource) reasons.push(`Source is ${host || "unknown"}, not nafdac.gov.ng`);

  const text = `${a.title}\n${a.bodyText}`;
  const falsifiedWords = /falsified|fake|counterfeit/i;
  const typeOk = QUALIFYING.has(a.alertType) || (a.alertType === "substandard" && falsifiedWords.test(text));
  if (!typeOk) reasons.push(`Type "${a.alertType}" is not counterfeit, falsified, recall or unregistered`);

  if (!a.nrns.length) reasons.push("No NAFDAC number was found");
  const normText = text.toUpperCase().replace(/[\u2013\u2014]/g, "-");
  for (const n of a.nrns) {
    const norm = normalizeNrn(n);
    const [p, num] = (norm ?? "").split("-");
    const exact = !!norm && new RegExp(`\\b${p}\\s*[-/ ]\\s*${num}\\b`).test(normText);
    if (!exact) {
      reasons.push(`NAFDAC number ${n} does not appear exactly in the alert text`);
      continue;
    }
    if (!nrnInGreenbook(norm!)) {
      const sentence = sourceSentence(a.bodyText, norm!) ?? "";
      if (!falsifiedWords.test(sentence)) reasons.push(`NAFDAC number ${n} is not in the Greenbook and the sentence naming it does not call it falsified`);
    }
  }
  const conf = a.modelConfidence ?? 0;
  if (conf < 0.85) reasons.push(`Extraction confidence ${conf.toFixed(2)} is below 0.85`);

  if (reasons.length) return { decision: "needs_approval", reasons, confidence: conf };
  return { decision: "auto_approve", reasons: ["Official source, qualifying type, exact NAFDAC numbers, confirmed against the Greenbook or named as falsified, high confidence"], confidence: conf };
}
