// v1.1.0 rule logic. Every decision here is matched in code against rules.v2.json and the v1
// rules: the model is never asked whether something is a clash, a red flag or a high reading.
import v2 from "./rules.v2.json" with { type: "json" };
import { evaluateRules, type Lang, type RuleHit, type RulePack, type RulePerson, type Severity } from "./engine.js";
import { splitIngredients } from "./ingredients.js";

export const RULES_V2_VERSION = v2.version;
type Text = Record<Lang, string>;

function fill(t: string, data: Record<string, string | number>): string {
  return t.replace(/\{(\w+)\}/g, (_, k: string) => String(data[k] ?? ""));
}

/** Every rule id added in v1.1.0, with its source, for the admin sign-off list. */
export function v2RuleCatalogue(): Array<{ id: string; flag: string; source: string; reviewStatus: string }> {
  const out: Array<{ id: string; flag: string; source: string; reviewStatus: string }> = [];
  for (const r of v2.g6pd.rules) out.push({ id: r.id, flag: v2.g6pd.flag, source: r.source, reviewStatus: r.reviewStatus });
  out.push({ id: "COURSE_ANTIBIOTIC", flag: v2.courses.antibiotic.flag, source: v2.courses.antibiotic.source, reviewStatus: v2.courses.antibiotic.reviewStatus });
  out.push({ id: "MALARIA_TEST_NUDGE", flag: v2.courses.antimalarial.flag, source: v2.courses.antimalarial.source, reviewStatus: v2.courses.antimalarial.reviewStatus });
  for (const r of v2.redFlags.rules) out.push({ id: r.id, flag: v2.redFlags.flag, source: r.source, reviewStatus: r.reviewStatus });
  out.push({ id: "READING_BP", flag: v2.readings.flag, source: v2.readings.bp.source, reviewStatus: v2.readings.bp.reviewStatus });
  out.push({ id: "READING_SUGAR", flag: v2.readings.flag, source: v2.readings.sugar.source, reviewStatus: v2.readings.sugar.reviewStatus });
  out.push({ id: "FASTING_FLEXIBLE", flag: v2.fasting.flag, source: v2.fasting.source, reviewStatus: v2.fasting.reviewStatus });
  out.push({ id: "DISPOSAL_GUIDANCE", flag: v2.disposal.flag, source: v2.disposal.source, reviewStatus: v2.disposal.reviewStatus });
  out.push({ id: "FAMILY_DUPLICATE", flag: "family_duplicates", source: "Kabinet safety principle 6: the same ingredient in another person's active pack in the household (api/src/services/check.ts)", reviewStatus: "pending_pharmacist_review" });
  out.push({ id: "DISCHARGE_TIMES", flag: "discharge_mode", source: "Common prescription frequency wording (OD, BD, TDS, QDS, nocte) mapped to fixed reminder times in app/lib/services/discharge.dart", reviewStatus: "pending_pharmacist_review" });
  return out;
}

// ---------------- Clash watch ----------------

export type ClashNote = { packId: string; otherPackId: string | null; ruleId: string; severity: Severity; text: Text };
const CLASH_RULES = new Set(["R1_DUPLICATE_INGREDIENT", "R4_ALLERGY", "R5_AGE_NOT_FOR_BAND", "R6_PREGNANCY_CONTRAINDICATED", "R6B_PREGNANCY_WARNING", "R5B_AGE_UNCLEAR_CHILD"]);

/**
 * Re-checks every active pack for one person against the others and the current health details.
 * Used when a pack is added or the profile changes. Returns notes per pack; nothing here comes
 * from the model.
 */
export function clashWatch(person: RulePerson, packs: Array<RulePack & { id: string; leafletText?: string | null }>, opts: { g6pd?: boolean; now?: Date } = {}): ClashNote[] {
  const notes: ClashNote[] = [];
  for (const p of packs) {
    const others = packs.filter((o) => o.id !== p.id);
    const hits = evaluateRules({ person, pack: p, cabinet: others, leafletText: p.leafletText ?? null, now: opts.now });
    for (const h of hits) {
      if (!CLASH_RULES.has(h.ruleId)) continue;
      const other = h.ruleId === "R1_DUPLICATE_INGREDIENT" ? others.find((o) => o.name === h.data.otherPack)?.id ?? null : null;
      notes.push({ packId: p.id, otherPackId: other, ruleId: h.ruleId, severity: h.severity, text: h.text });
    }
    if (opts.g6pd) for (const g of g6pdHits(person, p)) notes.push({ packId: p.id, otherPackId: null, ruleId: g.ruleId, severity: g.severity, text: g.text });
  }
  return notes;
}

// ---------------- G6PD (always amber) ----------------

export type HealthExtras = { g6pd?: "deficient" | "normal" | "unknown" | null; genotype?: string | null };

export function g6pdHits(person: RulePerson & { health: RulePerson["health"] & HealthExtras }, pack: RulePack): RuleHit[] {
  if (person.health.g6pd !== "deficient") return [];
  const ings = splitIngredients(pack.ingredients);
  const out: RuleHit[] = [];
  for (const r of v2.g6pd.rules) {
    const match = ings.find((i) => r.ingredients.some((x) => i === x || i.includes(x)));
    if (match) out.push({ ruleId: r.id, severity: "amber", text: { ...v2.g6pd.text }, data: { ingredient: match, source: r.source } });
  }
  return out;
}

// ---------------- Courses ----------------

const isOneOf = (pack: RulePack, list: string[]): boolean => splitIngredients(pack.ingredients).some((i) => list.some((x) => i === x || i.includes(x)));
export const isAntibiotic = (pack: RulePack): boolean => isOneOf(pack, v2.courses.antibiotic.ingredients);
export const isAntimalarial = (pack: RulePack): boolean => isOneOf(pack, v2.courses.antimalarial.ingredients);

/** "Day 3 of 7". Course length only from the leaflet or the user, never guessed. */
export function courseDay(startedAt: Date, totalDays: number, now: Date, tzOffsetMin = 60): { day: number; total: number; done: boolean; text: Text } | null {
  if (!Number.isInteger(totalDays) || totalDays < 1 || totalDays > 60) return null;
  const local = (d: Date) => Math.floor((d.getTime() + tzOffsetMin * 60_000) / 86_400_000);
  const day = local(now) - local(startedAt) + 1;
  if (day < 1) return null;
  const shown = Math.min(day, totalDays);
  const data = { day: shown, total: totalDays };
  return { day: shown, total: totalDays, done: day > totalDays, text: { en: fill(v2.courses.antibiotic.text.en, data), pcm: fill(v2.courses.antibiotic.text.pcm, data) } };
}

/** Course length stated on the leaflet ("for 7 days", "5-day course"). Null when not stated. */
export function courseDaysFromLeaflet(text: string | null | undefined): { days: number; quote: string } | null {
  if (!text) return null;
  const m = text.match(/(?:for|over)\s+(\d{1,2})\s+days?\b|(\d{1,2})[\s-]days?\s+course/i);
  if (!m) return null;
  const days = Number(m[1] ?? m[2]);
  return days >= 1 && days <= 60 ? { days, quote: m[0] } : null;
}

export function malariaNudge(): { question: Text; info: Text } {
  return { question: { ...v2.courses.antimalarial.question }, info: { ...v2.courses.antimalarial.info } };
}

// ---------------- Side effect diary red flags ----------------

/** Red flag rule ids found in a diary note. Plain word matching in English and Pidgin. */
export function diaryRedFlags(note: string): string[] {
  const t = ` ${note.toLowerCase().replace(/’/g, "'").replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ")} `;
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // "wheez" is a stem on purpose; other patterns end on a word, allowing plain endings.
  return v2.redFlags.rules
    .filter((r) => r.patterns.some((p) => new RegExp(` ${esc(p)}${p === "wheez" ? "" : "(s|d|ed|ing|en)?(?= )"}`).test(t)))
    .map((r) => r.id);
}

export const redFlagText = (): Text => ({ ...v2.redFlags.text });

// ---------------- BP and sugar ----------------

export type BpReading = { kind: "bp"; systolic: number; diastolic: number };
export type SugarReading = { kind: "sugar"; mmol: number };

/** Flag code from the reviewed thresholds, or null. */
export function readingFlag(r: BpReading | SugarReading): "BP_HIGH" | "BP_LOW" | "SUGAR_HIGH" | "SUGAR_LOW" | null {
  if (r.kind === "bp") {
    const t = v2.readings.bp;
    if (r.systolic >= t.systolicAtOrAbove || r.diastolic >= t.diastolicAtOrAbove) return "BP_HIGH";
    if (r.systolic < t.systolicBelow) return "BP_LOW";
    return null;
  }
  const t = v2.readings.sugar;
  if (r.mmol < t.mmolBelow) return "SUGAR_LOW";
  if (r.mmol >= t.mmolAtOrAbove) return "SUGAR_HIGH";
  return null;
}

export const readingFlagText = (): Text => ({ ...v2.readings.text });
export const mgdlToMmol = (mgdl: number): number => Math.round((mgdl / 18.0) * 10) / 10;

export function validReading(r: BpReading | SugarReading): boolean {
  if (r.kind === "bp") return Number.isFinite(r.systolic) && Number.isFinite(r.diastolic) && r.systolic >= 50 && r.systolic <= 300 && r.diastolic >= 30 && r.diastolic <= 200 && r.systolic > r.diastolic;
  return Number.isFinite(r.mmol) && r.mmol >= 0.5 && r.mmol <= 40;
}

// ---------------- Fasting ----------------

export function leafletAllowsAnyTime(text: string | null | undefined): string | null {
  if (!text) return null;
  const lower = text.toLowerCase();
  for (const p of v2.fasting.flexiblePatterns) {
    const i = lower.indexOf(p);
    if (i >= 0) {
      const start = Math.max(0, lower.lastIndexOf(".", i) + 1);
      const end = lower.indexOf(".", i);
      return text.slice(start, end < 0 ? undefined : end + 1).trim();
    }
  }
  return null;
}

const toMin = (hhmm: string): number => {
  const [h, m] = hhmm.split(":").map(Number);
  return h! * 60 + m!;
};
const toHhmm = (min: number): string => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** Inside the eating window, which may run past midnight (19:00 to 04:30). */
export function inWindow(hhmm: string, start: string, end: string): boolean {
  const t = toMin(hhmm), s = toMin(start), e = toMin(end);
  return s <= e ? t >= s && t <= e : t >= s || t <= e;
}

/**
 * Fasting times for one pack. Moves the doses into the eating window only when the leaflet says the
 * medicine may be taken at any time or with or without food, keeping the same gap between doses:
 * every time moves by the same amount so the first dose is 30 minutes after the window opens.
 * If the moved times do not all fit, or the leaflet does not say so, the times are kept with
 * "Ask your pharmacist before changing these times".
 */
export function fastingTimes(times: string[], window: { start: string; end: string }, leafletText: string | null | undefined): { action: "keep" | "move" | "already"; times: string[]; quote: string | null; text?: Text } {
  if (times.every((t) => inWindow(t, window.start, window.end))) return { action: "already", times, quote: null };
  const quote = leafletAllowsAnyTime(leafletText);
  const keep = { action: "keep" as const, times, quote, text: { ...v2.fasting.keepText } };
  if (!quote || times.length === 0) return keep;
  const sorted = [...times].map(toMin).sort((x, y) => x - y);
  // The dosing day starts at the dose that follows the longest gap, so 22:00 and 08:00 stay a pair.
  let startIdx = 0, longest = -1;
  for (let i = 0; i < sorted.length; i++) {
    const prev = sorted[(i - 1 + sorted.length) % sorted.length]!;
    const gap = (sorted[i]! - prev + 1440) % 1440 || 1440;
    if (gap > longest) { longest = gap; startIdx = i; }
  }
  const ordered = [...sorted.slice(startIdx), ...sorted.slice(0, startIdx)];
  const offsets = ordered.map((t) => (t - ordered[0]! + 1440) % 1440);
  const first = toMin(window.start) + 30;
  const moved = offsets.map((o) => toHhmm((first + o) % 1440));
  if (!moved.every((t) => inWindow(t, window.start, window.end))) return keep;
  return { action: "move", times: moved, quote };
}

// ---------------- Refill ----------------

/**
 * Days of medicine left, from the pack size and the doses marked taken (or the days since the
 * start when tracking by date). Null when the user did not give a pack size.
 */
export function refillEstimate(p: { packSize?: number | null; unitsPerDose?: number | null; dosesPerDay: number; trackByDate?: boolean; startedAt: Date; takenCount: number }, now: Date): { unitsLeft: number; daysLeft: number; runOutOn: string; remind: boolean } | null {
  if (!p.packSize || p.packSize <= 0 || p.dosesPerDay <= 0) return null;
  const per = p.unitsPerDose && p.unitsPerDose > 0 ? p.unitsPerDose : 1;
  const used = p.trackByDate ? Math.max(0, Math.floor((now.getTime() - p.startedAt.getTime()) / 86_400_000)) * p.dosesPerDay * per : p.takenCount * per;
  const unitsLeft = Math.max(0, p.packSize - used);
  const daysLeft = Math.floor(unitsLeft / (per * p.dosesPerDay));
  const runOut = new Date(now.getTime() + daysLeft * 86_400_000);
  return { unitsLeft, daysLeft, runOutOn: runOut.toISOString().slice(0, 10), remind: daysLeft <= 3 };
}

// ---------------- Monthly sweep and weekly digest ----------------

export const disposalText = (): Text => ({ ...v2.disposal.text });

export type SweepPack = { id: string; name: string; status: string; expiryDate?: Date | null; lastTakenAt?: Date | null; recalled?: boolean };

/** Monthly sweep checklist: expired, finished, recalled, plus expiring within 60 days and not taken for 30 days. */
export function monthlySweep(packs: SweepPack[], now: Date): { expired: string[]; finished: string[]; recalled: string[]; expiringSoon: string[]; unused: string[] } {
  const day = 86_400_000;
  const active = packs.filter((p) => p.status === "active");
  return {
    finished: packs.filter((p) => p.status === "finished").map((p) => p.id),
    expired: active.filter((p) => p.expiryDate && p.expiryDate.getTime() < now.getTime()).map((p) => p.id),
    expiringSoon: active.filter((p) => p.expiryDate && p.expiryDate.getTime() >= now.getTime() && p.expiryDate.getTime() - now.getTime() <= 60 * day).map((p) => p.id),
    unused: active.filter((p) => p.lastTakenAt && now.getTime() - p.lastTakenAt.getTime() > 30 * day).map((p) => p.id),
    recalled: active.filter((p) => p.recalled).map((p) => p.id),
  };
}

/**
 * Weekly digest numbers and the words read out. Counts only: no medicine names, no advice, so the
 * text is safe for a voice note on a shared phone.
 */
export function weeklyDigest(d: { person: string; taken: number; missed: number; refillsDue: number; alerts: number }): Text {
  const en = [`This week for ${d.person}: ${d.taken} doses taken, ${d.missed} missed.`];
  const pcm = [`This week for ${d.person}: ${d.taken} dose wey dem take, ${d.missed} wey dem miss.`];
  if (d.refillsDue) {
    en.push(`${d.refillsDue} ${d.refillsDue === 1 ? "medicine is" : "medicines are"} running low.`);
    pcm.push(`${d.refillsDue} medicine dey near finish.`);
  }
  if (d.alerts) {
    en.push(`${d.alerts} new ${d.alerts === 1 ? "alert" : "alerts"} in Kabinet. Open the app to see ${d.alerts === 1 ? "it" : "them"}.`);
    pcm.push(`${d.alerts} new alert dey Kabinet. Open the app make you see am.`);
  }
  return { en: en.join(" "), pcm: pcm.join(" ") };
}
