import { decryptJson, encryptJson } from "../lib/crypto.js";
import type { Db } from "../lib/db.js";
import type { HealthProfile, RulePerson } from "../rules/engine.js";
import { HttpError } from "../auth.js";

export const AGE_BANDS = ["under-1", "1-5", "6-11", "12-17", "18-64", "65+"] as const;

export type PersonOut = { id: string; displayName: string; health: HealthProfile; createdAt: Date };

export async function toPersonOut(p: { id: string; displayName: string; healthEnc: string; createdAt: Date }): Promise<PersonOut> {
  return { id: p.id, displayName: p.displayName, health: await decryptJson<HealthProfile>(p.healthEnc), createdAt: p.createdAt };
}

export async function encryptHealth(h: HealthProfile): Promise<string> {
  return encryptJson({
    ageBand: h.ageBand ?? null,
    sex: h.sex ?? null,
    weightKg: h.weightKg ?? null,
    pregnant: !!h.pregnant,
    breastfeeding: !!h.breastfeeding,
    allergies: (h.allergies ?? []).slice(0, 30),
    conditions: (h.conditions ?? []).slice(0, 30),
    g6pd: h.g6pd ?? null,
    genotype: h.genotype ?? null,
    emergencyContact: h.emergencyContact ?? null,
    birthDate: h.birthDate ?? null,
  });
}

export async function hasConsent(d: Db, householdId: string): Promise<boolean> {
  const c = await d.consent.findFirst({ where: { householdId, scope: "health_data", withdrawnAt: null } });
  return !!c;
}

export async function requireConsent(d: Db, householdId: string): Promise<void> {
  if (!(await hasConsent(d, householdId))) throw new HttpError(403, "consent_required", "Health data consent is needed first");
}

export async function loadRulePerson(d: Db, householdId: string | null, personId: string | null | undefined): Promise<RulePerson | null> {
  if (!personId || !householdId) return null;
  const p = await d.person.findFirst({ where: { id: personId, householdId, deletedAt: null } });
  if (!p) throw new HttpError(404, "person_not_found");
  const out = await toPersonOut(p);
  return { id: out.id, displayName: out.displayName, health: out.health };
}
