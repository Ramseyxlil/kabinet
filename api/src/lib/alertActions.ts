import type { Db } from "./db.js";
import { js, pj } from "./json.js";
import { clearApprovedAlertsCache, ingredientAlertText, ingredientMatched, runAlertMatch } from "./match.js";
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
  clearApprovedAlertsCache();
  const before = new Set((await d.alertMatch.findMany({ where: { alertId }, select: { packId: true } })).map((m) => m.packId));
  const r = await runAlertMatch(d, [alertId]);
  const matches = await d.alertMatch.findMany({ where: { alertId } });
  let notified = 0;
  for (const m of matches) {
    const pack = await d.pack.findUnique({ where: { id: m.packId } });
    if (!pack || pack.deletedAt) continue;
    const reasons = pj<(Reason & { alertId?: string })[]>(pack.verdictReasons, []);
    // A name-only match, or an alert SCOUT published as a notice (alertType "notice"), is amber, never red.
    // An ingredient match ("Levamisole-containing medicines") is amber too: the pack is not named.
    const ingredient = m.matchedOn === "ingredient" ? ingredientMatched(a.products, pack.ingredients) : null;
    const nameOnly = m.matchedOn === "name" || m.matchedOn === "ingredient" || a.alertType === "notice";
    if (!reasons.some((x) => x.alertId === alertId)) {
      const reason = alertReason(alertId, a.title, { verdict: pack.verdict, reasons });
      if (nameOnly) {
        reason.severity = "amber";
        reason.code = ingredient ? "NAFDAC_INGREDIENT_ALERT" : a.alertType === "notice" ? "NAFDAC_NOTICE" : "NAFDAC_NAME_ALERT";
        reason.text = ingredient
          ? ingredientAlertText(ingredient, a.title, a.bodyText)
          : a.alertType === "notice"
            ? { en: `NAFDAC has a notice about this product (${a.title}). Ask your pharmacist about it before you take it.`, pcm: `NAFDAC get notice about this product (${a.title}). Ask your pharmacist before you take am.` }
            : { en: `NAFDAC has warned about a product with this name (${a.title}). Check the pack with your pharmacist before you take it.`, pcm: `NAFDAC don warn about product wey get this name (${a.title}). Make your pharmacist check the pack before you take am.` };
      }
      const next = [reason, ...reasons];
      const verdict = nameOnly ? (pack.verdict === "red" ? "red" : "amber") : "red";
      await d.pack.update({ where: { id: pack.id }, data: { verdict, verdictReasons: js(next), verdictUpdatedAt: new Date() } });
    }
    if (before.has(m.packId)) continue;
    const res = await notifyHousehold(d, {
      householdId: m.householdId,
      type: "alert_match",
      priority: nameOnly ? "normal" : "critical",
      title: { en: `NAFDAC alert: ${pack.name}`, pcm: `NAFDAC alert: ${pack.name}` },
      body: ingredient
        ? {
            en: `NAFDAC has an alert about medicines containing ${ingredient}, and ${pack.name} in your cabinet contains it. Talk to your pharmacist before you take it.`,
            pcm: `NAFDAC don put alert about medicine wey get ${ingredient}, and ${pack.name} for your cabinet get am. Talk to your pharmacist before you take am.`,
          }
        : nameOnly
        ? {
            en: `NAFDAC has warned about a product with the same name as ${pack.name} in your cabinet. Check the pack with your pharmacist before you take it.`,
            pcm: `NAFDAC don warn about product wey get the same name as ${pack.name} for your cabinet. Make your pharmacist check am before you take am.`,
          }
        : {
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
        priority: nameOnly ? "normal" : "critical",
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
  clearApprovedAlertsCache();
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
  /** Kept for the record only. Whether each field was read cleanly is checked against the page itself. */
  modelConfidence: number | null;
  /** Product names and batches the reader extracted. */
  products?: Array<{ name: string; batches?: string[] }>;
  batches?: string[];
};

export type Unclear = { field: string; value: string; why: string };
export type TriageResult = { decision: "auto_approve" | "auto_skip" | "needs_approval"; reasons: string[]; confidence: number; unclear?: Unclear[]; /** The type after reading NAFDAC's title (the reader's "other" can become "recall"). */ type?: string };

/** Words on the page that back up each alert type. The type the reader chose must be written there. */
const TYPE_WORDS: Record<string, RegExp> = {
  counterfeit: /counterfeit|falsified|fake/i,
  falsified: /counterfeit|falsified|fake/i,
  recall: /recall|mop[\s-]*up|withdraw/i,
  unregistered: /unregistered|not\s+registered|without\s+(?:nafdac\s+)?registration/i,
};
const MARKED = /unregistered|not\s+registered|falsified|counterfeit|fake/i;

/** A batch is on the page when its letters and digits appear there in order (spacing, dashes and quotes aside). */
function batchOnPage(text: string, value: string): boolean {
  const alnum = (x: string) => x.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const v = alnum(value);
  return v.length >= 2 && alnum(text).includes(v);
}

/** A product name is on the page when every one of its words is there (word order and spacing aside). */
function nameOnPage(text: string, value: string): boolean {
  const words = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter(Boolean);
  const page = new Set(words(text));
  const flat = words(text).join("");
  const w = words(value);
  // "500mg" on the page may be "500 mg" in the name, or the other way round.
  return w.length > 0 && w.every((x) => page.has(x) || flat.includes(x));
}

/**
 * SCOUT's strict rules (code decides; the reader only extracted the fields). An alert is published
 * only when every field was read straight from NAFDAC's own page: the type is written there, every
 * product name, NAFDAC number and batch appears word for word, and each NAFDAC number is in the
 * Greenbook or the page clearly calls the product unregistered or falsified. Otherwise it goes to
 * the owner, naming exactly which field is unclear.
 */
export function triageAlert(a: TriageInput, nrnInGreenbook: (nrn: string) => boolean, nameInGreenbook: (name: string) => boolean = () => false): TriageResult {
  const conf = a.modelConfidence ?? 0;
  if (!a.isMedicine) {
    // Home products (food, infant formula, cosmetics, herbal) always go to a person; anything else is skipped.
    if (["food", "infant_formula", "cosmetic", "herbal"].includes(a.productCategory ?? "")) {
      return { decision: "needs_approval", reasons: [`Home product (${a.productCategory}): reviewed by a person`], confidence: 1, unclear: [{ field: "Category", value: a.productCategory ?? "", why: "Home products are always reviewed by a person" }] };
    }
    return { decision: "auto_skip", reasons: ["Not a medicine or home product"], confidence: 1 };
  }
  if (!a.concernsNigeria) return { decision: "auto_skip", reasons: ["Foreign only"], confidence: 1 };

  const unclear: Unclear[] = [];
  let host = "";
  try {
    host = new URL(a.sourceUrl).host;
  } catch {
    /* invalid */
  }
  if (host !== "nafdac.gov.ng" && host !== "www.nafdac.gov.ng") unclear.push({ field: "Source", value: host || "unknown", why: "Not NAFDAC's own website" });

  const text = `${a.title}\n${a.bodyText}`;
  // The type comes from NAFDAC's own title when the reader could not place it.
  const fromTitle = /unregistered|not\s+registered/i.test(a.title) ? "unregistered" : /falsified|counterfeit|fake/i.test(a.title) ? "counterfeit" : /recall|withdraw|mop[\s-]*up/i.test(a.title) ? "recall" : null;
  const typeKey = a.alertType === "substandard" && /falsified|counterfeit|fake/i.test(text) ? "falsified" : a.alertType === "other" && fromTitle ? fromTitle : a.alertType;
  const typeWords = TYPE_WORDS[typeKey];
  // A notice that is not a recall, counterfeit or unregistered alert (a discontinued registration, a
  // poisoning warning, a watchlist) is published as a notice: it can only ever give amber, never red.
  const notice = typeKey === "other";
  if (!typeWords && !notice) unclear.push({ field: "Alert type", value: a.alertType, why: "Not a recall, counterfeit, falsified, unregistered or notice alert" });
  else if (typeWords && !typeWords.test(text)) unclear.push({ field: "Alert type", value: a.alertType, why: "The page does not use that word" });

  const products = (a.products ?? []).filter((p) => p.name?.trim()).map((p) => ({ ...p, batches: realBatches(p.batches ?? []) }));
  if (!products.length && !notice) unclear.push({ field: "Product name", value: "", why: "No product name was read" });
  for (const p of products) if (!nameOnPage(text, p.name)) unclear.push({ field: "Product name", value: p.name, why: "Not written on NAFDAC's page" });

  const marked = MARKED.test(text);
  const normText = text.toUpperCase().replace(/[\u2013\u2014]/g, "-");
  for (const n of a.nrns) {
    const norm = normalizeNrn(n);
    const [px, num] = (norm ?? "").split("-");
    // NAFDAC sometimes prints a suffix letter after the number ("A7-103321L").
    const exact = !!norm && new RegExp(`\\b${px}\\s*[-/ ]\\s*${num}[A-Z]?\\b`).test(normText);
    if (!exact) unclear.push({ field: "NAFDAC number", value: n, why: "Not written exactly on NAFDAC's page" });
    else if (!nrnInGreenbook(norm!) && !marked) unclear.push({ field: "NAFDAC number", value: n, why: "Not in the Greenbook, and the page does not call the product unregistered or falsified" });
  }
  const batches = realBatches([...new Set([...(a.batches ?? []), ...products.flatMap((p) => p.batches ?? [])])]);
  // No NAFDAC number: a batch-only alert is fine (it matches a pack only on the exact batch); so is an
  // unregistered or falsified product (it only ever gives amber or red with the alert's words), and a
  // notice (amber only).
  if (!a.nrns.length && !batches.length && !marked && !notice && !products.some((p) => nameInGreenbook(p.name))) {
    unclear.push({ field: "NAFDAC number", value: "", why: "No NAFDAC number or batch on the page, and the product is not marked unregistered or falsified" });
  }
  for (const b of batches) if (!batchOnPage(text, b)) unclear.push({ field: "Batch", value: b, why: "Not written on NAFDAC's page" });

  const reasons = unclear.map((u) => `${u.field}${u.value ? ` ${u.value}` : ""}: ${u.why}`);
  if (unclear.length) return { decision: "needs_approval", reasons, confidence: conf, unclear, type: typeKey };
  return {
    decision: "auto_approve",
    reasons: [notice ? "A NAFDAC notice read straight from its page; published as a notice, which only ever gives amber" : "Read straight from NAFDAC's page: type, product names, NAFDAC numbers and batches all written there; numbers in the Greenbook or the product marked unregistered or falsified"],
    confidence: conf,
    type: typeKey,
  };
}

/** "All batches", "N/A" or an empty value is not a batch: the alert covers the whole product. */
export function realBatches(values: string[]): string[] {
  return values.filter((b) => {
    const v = (b ?? "").trim();
    return v.length >= 2 && /[0-9]/.test(v) && !/^(all\b|all[\s-]*batch|every|n\/?a$|none$|various|unknown)/i.test(v);
  });
}


/** Confidence the batch is capped at when it decides the verdict: below the app's 0.85 line, so the
 * person always ticks "I checked this against the pack" or corrects it. */
export const BATCH_MUST_CHECK = 0.5;

/**
 * A batch number decides the verdict only when an approved NAFDAC alert lists batches for this
 * product. Then a confident misread could hide a recall (the 2 Dec 2026 photo run read a worn
 * "NC25551" as "NC2555"), so the person always checks the batch against the pack, however sure the
 * reading is. Returns true when the batch was marked for checking.
 */
export async function requireBatchCheck(d: Db, f: { nrn: { value: string | null }; batch: { value: string | null; confidence: number }; name?: { value: string | null } }): Promise<boolean> {
  if (!f.batch.value) return false;
  const nrn = normalizeNrn(f.nrn.value);
  const { namesAgree, approvedNafdacAlerts } = await import("./match.js");
  const alerts = (await approvedNafdacAlerts(d)).filter((a) => a.batches !== "[]");
  const relevant = alerts.some((a) => {
    if (!pj<string[]>(a.batches, []).some((b) => b && b.trim())) return false;
    const nrns = pj<string[]>(a.nrns, []).map(normalizeNrn).filter(Boolean);
    if (nrn && nrns.includes(nrn)) return true;
    return !nrns.length && pj<Array<{ name: string }>>(a.products, []).some((p) => namesAgree(f.name?.value ?? null, p.name ?? ""));
  });
  if (relevant && f.batch.confidence > BATCH_MUST_CHECK) f.batch.confidence = BATCH_MUST_CHECK;
  return relevant;
}
