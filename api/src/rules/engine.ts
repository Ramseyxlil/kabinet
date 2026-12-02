import rulesData from "./rules.v1.json" with { type: "json" };
import { allergyTargets, classOf, splitIngredients } from "./ingredients.js";
import { findAgeLimit, findPregnancyStatements, lowestChildAge, mentionsChildUse } from "./leafletText.js";
import { normalizeBatch, normalizeNrn } from "../lib/nrn.js";
import { isExpired } from "../lib/dates.js";

export type Lang = "en" | "pcm";
export type Severity = "red" | "amber";
export type AgeBand = "under-1" | "1-5" | "6-11" | "12-17" | "18-64" | "65+";

export type HealthProfile = {
  ageBand?: AgeBand | null;
  sex?: "female" | "male" | "other" | null;
  weightKg?: number | null;
  pregnant?: boolean;
  breastfeeding?: boolean;
  allergies?: string[];
  conditions?: string[];
  /** v1.1.0, optional: used only by the G6PD rules (amber) behind pgx_checks. */
  g6pd?: "normal" | "deficient" | "unknown" | null;
  genotype?: "AA" | "AS" | "SS" | "AC" | "SC" | "unknown" | null;
  emergencyContact?: { name: string; phone: string } | null;
  birthDate?: string | null;
};

export type RulePerson = { id: string; displayName: string; health: HealthProfile };
export type RulePack = {
  id?: string;
  name: string;
  ingredients: string[];
  nrn?: string | null;
  batch?: string | null;
  expiryDate?: Date | null;
};
export type RuleAlert = { id: string; title: string; nrns: string[]; batches: string[] };

export type RuleInput = {
  person?: RulePerson | null;
  pack: RulePack;
  /** Other ACTIVE packs for the same person. */
  cabinet?: RulePack[];
  /** Approved alerts only. */
  alerts?: RuleAlert[];
  leafletText?: string | null;
  now?: Date;
};

export type RuleHit = {
  ruleId: string;
  severity: Severity;
  text: Record<Lang, string>;
  data: Record<string, string>;
};

type RuleDef = (typeof rulesData.rules)[number];
export const RULES: RuleDef[] = rulesData.rules;
export const RULES_VERSION = rulesData.version;
const bands = rulesData.ageBands as Record<AgeBand, { min: number; max: number; label: Record<Lang, string> }>;

function rule(id: string): RuleDef {
  const r = RULES.find((x) => x.id === id);
  if (!r) throw new Error(`unknown rule ${id}`);
  return r;
}

function fill(template: string, data: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => data[k] ?? "");
}

function hit(id: string, data: Record<string, string>, perLang?: Partial<Record<Lang, Record<string, string>>>): RuleHit {
  const r = rule(id);
  return {
    ruleId: r.id,
    severity: r.severity as Severity,
    text: {
      en: fill(r.text.en, { ...data, ...(perLang?.en ?? {}) }),
      pcm: fill(r.text.pcm, { ...data, ...(perLang?.pcm ?? {}) }),
    },
    data,
  };
}

function fmtDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function evaluateRules(input: RuleInput): RuleHit[] {
  const now = input.now ?? new Date();
  const hits: RuleHit[] = [];
  const pack = input.pack;
  const ingredients = splitIngredients(pack.ingredients);
  const personName = input.person?.displayName ?? "This person";
  const health = input.person?.health ?? {};

  // R2 expired
  if (isExpired(pack.expiryDate, now)) hits.push(hit("R2_EXPIRED", { expiry: fmtDate(pack.expiryDate!) }));

  // R3 approved NAFDAC alert
  const nrn = normalizeNrn(pack.nrn);
  const batch = normalizeBatch(pack.batch);
  for (const a of input.alerts ?? []) {
    const nrnHit = !!nrn && a.nrns.some((x) => normalizeNrn(x) === nrn);
    if (!nrnHit) continue;
    const alertBatches = a.batches.map(normalizeBatch).filter((b): b is string => !!b);
    if (alertBatches.length && !(batch && alertBatches.includes(batch))) continue;
    hits.push(hit("R3_NAFDAC_ALERT", { alertTitle: a.title, alertId: a.id, matchedOn: alertBatches.length ? "nrn+batch" : "nrn" }));
  }

  if (input.person) {
    // R1 duplicate ingredient in the same person's active cabinet
    for (const ing of ingredients) {
      const other = (input.cabinet ?? []).find((p) => p.id !== pack.id && splitIngredients(p.ingredients).includes(ing));
      if (other) hits.push(hit("R1_DUPLICATE_INGREDIENT", { person: personName, ingredient: ing, otherPack: other.name }));
    }

    // R4 allergy, by ingredient or by class
    for (const allergy of health.allergies ?? []) {
      const t = allergyTargets(allergy);
      const match = ingredients.find((i) => t.members.includes(i) || (t.className !== null && classOf(i) === t.className));
      if (match) hits.push(hit("R4_ALLERGY", { person: personName, allergy, ingredient: match }));
    }

    // R5 age band, only on clear text. Children without clear text get amber.
    const band = health.ageBand ? bands[health.ageBand] : undefined;
    if (band && health.ageBand) {
      const limit = findAgeLimit(input.leafletText);
      const isChild = band.max < 12;
      if (limit && band.max < limit.minAgeYears) {
        hits.push(hit("R5_AGE_NOT_FOR_BAND", { person: personName, quote: limit.quote, ageBand: band.label.en }, { pcm: { ageBand: band.label.pcm } }));
      } else if (limit && band.min < limit.minAgeYears) {
        hits.push(hit("R5B_AGE_UNCLEAR_CHILD", { ageBand: band.label.en }, { pcm: { ageBand: band.label.pcm } }));
      } else if (isChild && !limit && !mentionsChildUse(input.leafletText)) {
        hits.push(hit("R5B_AGE_UNCLEAR_CHILD", { ageBand: band.label.en }, { pcm: { ageBand: band.label.pcm } }));
      } else {
        // The leaflet gives children a use only from some age, and this person may be younger: unclear, never green.
        const youngest = lowestChildAge(input.leafletText);
        if (youngest !== null && band.min < youngest && band.max < 18) hits.push(hit("R5B_AGE_UNCLEAR_CHILD", { ageBand: band.label.en }, { pcm: { ageBand: band.label.pcm } }));
      }
    }

    // R6 pregnancy and breastfeeding, only on clear text
    const states: Array<{ topic: "pregnancy" | "breastfeeding"; en: string; pcm: string }> = [];
    if (health.pregnant) states.push({ topic: "pregnancy", en: "pregnant", pcm: "get belle" });
    if (health.breastfeeding) states.push({ topic: "breastfeeding", en: "breastfeeding", pcm: "dey give breast" });
    if (states.length) {
      const statements = findPregnancyStatements(input.leafletText);
      for (const st of states) {
        const ban = statements.find((s) => s.topic === st.topic && s.kind === "contraindicated");
        const warn = statements.find((s) => s.topic === st.topic && s.kind === "warning");
        if (ban) hits.push(hit("R6_PREGNANCY_CONTRAINDICATED", { person: personName, quote: ban.quote, state: st.en }, { pcm: { state: st.pcm } }));
        else if (warn) hits.push(hit("R6B_PREGNANCY_WARNING", { quote: warn.quote, state: st.en }, { pcm: { state: st.pcm } }));
      }
    }
  }
  return hits;
}
