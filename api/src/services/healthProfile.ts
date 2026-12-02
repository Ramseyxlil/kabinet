// Health profile: one timeline of conditions, allergies, medicines, immunisations, readings, lab
// results and documents; the immunisation schedule; and export as FHIR R4. Kabinet stores what the
// person confirmed and never interprets results.
import schedule from "../rules/immunisation.ng.json" with { type: "json" };
import { azureCredential } from "../lib/azure.js";

// ---------------- immunisation ----------------

export type ImmunisationStatus = { key: string; name: string; dueAt: string; status: "given" | "due" | "overdue" | "upcoming"; givenAt: string | null };
export const IMMUNISATION_SOURCE = schedule.source;

const day = 86_400_000;

export function immunisationStatus(birthDate: Date, sex: string | null | undefined, given: { vaccineKey: string; givenAt: Date }[], now = new Date()): ImmunisationStatus[] {
  return schedule.vaccines
    .filter((v) => !("sex" in v) || !v.sex || v.sex === sex)
    .map((v) => {
      const due = new Date(birthDate.getTime() + v.ageDays * day);
      const g = given.find((x) => x.vaccineKey === v.key);
      const status: ImmunisationStatus["status"] = g ? "given" : now < due ? "upcoming" : now.getTime() <= due.getTime() + v.graceDays * day ? "due" : "overdue";
      return { key: v.key, name: v.name, dueAt: due.toISOString().slice(0, 10), status, givenAt: g ? g.givenAt.toISOString().slice(0, 10) : null };
    });
}

export const vaccineKeys = new Set(schedule.vaccines.map((v) => v.key));

// ---------------- FHIR R4 ----------------

type Person = { id: string; displayName: string; health: { ageBand?: string | null; sex?: string | null; birthDate?: string | null; allergies?: string[]; conditions?: string[] } };
type Pack = { id: string; name: string; status: string; ingredients: string[]; addedAt: Date };
type Reading = { id: string; kind: string; at: Date; values: Record<string, number> };
type Lab = { id: string; takenAt: Date; data: { title?: string; items: { name: string; value: string; unit?: string | null; range?: string | null }[] } };
type Imm = { id: string; vaccineKey: string; givenAt: Date };

const LOINC: Record<string, { code: string; display: string; unit: string }> = {
  systolic: { code: "8480-6", display: "Systolic blood pressure", unit: "mm[Hg]" },
  diastolic: { code: "8462-4", display: "Diastolic blood pressure", unit: "mm[Hg]" },
  mmol: { code: "15074-8", display: "Glucose [Moles/volume] in Blood", unit: "mmol/L" },
  mgdl: { code: "2339-0", display: "Glucose [Mass/volume] in Blood", unit: "mg/dL" },
  weight: { code: "29463-7", display: "Body weight", unit: "kg" },
};

/** A FHIR R4 collection Bundle of everything in the person's health profile. */
export function fhirBundle(p: Person, packs: Pack[], readings: Reading[], labs: Lab[], imms: Imm[], now = new Date()): Record<string, unknown> {
  const patientRef = `Patient/${p.id}`;
  const entries: Record<string, unknown>[] = [];
  const add = (resource: Record<string, unknown>) => entries.push({ fullUrl: `urn:uuid:${resource.id}`, resource });
  add({
    resourceType: "Patient",
    id: p.id,
    name: [{ text: p.displayName }],
    ...(p.health.sex && ["female", "male", "other"].includes(p.health.sex) ? { gender: p.health.sex } : {}),
    ...(p.health.birthDate ? { birthDate: p.health.birthDate } : {}),
  });
  for (const [i, a] of (p.health.allergies ?? []).entries()) {
    add({ resourceType: "AllergyIntolerance", id: `${p.id}-allergy-${i}`, patient: { reference: patientRef }, code: { text: a }, clinicalStatus: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical", code: "active" }] } });
  }
  for (const [i, c] of (p.health.conditions ?? []).entries()) {
    add({ resourceType: "Condition", id: `${p.id}-condition-${i}`, subject: { reference: patientRef }, code: { text: c }, clinicalStatus: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/condition-clinical", code: "active" }] } });
  }
  for (const k of packs) {
    add({
      resourceType: "MedicationStatement",
      id: k.id,
      subject: { reference: patientRef },
      status: k.status === "active" ? "active" : "completed",
      medicationCodeableConcept: { text: k.name },
      effectivePeriod: { start: k.addedAt.toISOString() },
      note: k.ingredients.length ? [{ text: `Ingredients: ${k.ingredients.join(", ")}` }] : undefined,
    });
  }
  const names = Object.fromEntries(schedule.vaccines.map((v) => [v.key, v.name]));
  for (const m of imms) {
    add({ resourceType: "Immunization", id: m.id, patient: { reference: patientRef }, status: "completed", vaccineCode: { text: names[m.vaccineKey] ?? m.vaccineKey }, occurrenceDateTime: m.givenAt.toISOString().slice(0, 10) });
  }
  for (const r of readings) {
    for (const [k, v] of Object.entries(r.values)) {
      if (typeof v !== "number") continue;
      const l = LOINC[k];
      add({
        resourceType: "Observation",
        id: `${r.id}-${k}`,
        status: "final",
        subject: { reference: patientRef },
        effectiveDateTime: r.at.toISOString(),
        code: l ? { coding: [{ system: "http://loinc.org", code: l.code, display: l.display }], text: l.display } : { text: k },
        valueQuantity: { value: v, unit: l?.unit ?? "" },
      });
    }
  }
  for (const lab of labs) {
    lab.data.items.forEach((it, i) => {
      add({
        resourceType: "Observation",
        id: `${lab.id}-${i}`,
        status: "final",
        subject: { reference: patientRef },
        effectiveDateTime: lab.takenAt.toISOString(),
        category: [{ coding: [{ system: "http://terminology.hl7.org/CodeSystem/observation-category", code: "laboratory" }] }],
        code: { text: it.name },
        valueString: [it.value, it.unit].filter(Boolean).join(" "),
        ...(it.range ? { referenceRange: [{ text: it.range }] } : {}),
      });
    });
  }
  return { resourceType: "Bundle", type: "collection", timestamp: now.toISOString(), entry: entries };
}

// ---------------- lab report reading (Document Intelligence) ----------------

export type LabItem = { name: string; value: string; unit: string | null; range: string | null; confidence: number; unclear: boolean };

export interface LabReader {
  read(image: Buffer, contentType: string): Promise<LabItem[]>;
}

/** Turns table rows into items: a name, then a value with a number, then optional unit and range. */
export function labItemsFromTables(tables: { cells: { rowIndex: number; columnIndex: number; content: string; confidence?: number }[] }[]): LabItem[] {
  const out: LabItem[] = [];
  for (const t of tables) {
    const rows = new Map<number, string[]>();
    for (const c of t.cells) {
      const r = rows.get(c.rowIndex) ?? [];
      r[c.columnIndex] = c.content.trim();
      rows.set(c.rowIndex, r);
    }
    for (const r of rows.values()) {
      const cells = r.map((x) => x ?? "");
      const vi = cells.findIndex((x, i) => i > 0 && /\d/.test(x));
      if (vi < 1 || !/[a-z]/i.test(cells[0]!)) continue;
      const name = cells[0]!;
      const value = cells[vi]!;
      const unit = cells[vi + 1] && !/\d+\s*[-–]\s*\d+/.test(cells[vi + 1]!) ? cells[vi + 1]! : null;
      const range = cells.slice(vi + 1).find((x) => /\d+(\.\d+)?\s*[-–]\s*\d+(\.\d+)?/.test(x)) ?? null;
      const unclear = !/^[<>]?\s*\d+(\.\d+)?\s*[a-z/%]*$/i.test(value.replace(/\s+/g, " "));
      out.push({ name, value, unit, range, confidence: unclear ? 0.5 : 0.9, unclear });
    }
  }
  return out;
}

class AzureLabReader implements LabReader {
  async read(image: Buffer): Promise<LabItem[]> {
    const ep = (process.env.DOC_INTELLIGENCE_ENDPOINT ?? "").replace(/\/$/, "");
    const tok = await azureCredential().getToken("https://cognitiveservices.azure.com/.default");
    const h = { Authorization: `Bearer ${tok!.token}`, "Content-Type": "application/json" };
    const start = await fetch(`${ep}/documentintelligence/documentModels/prebuilt-layout:analyze?api-version=2024-11-30`, { method: "POST", headers: h, body: JSON.stringify({ base64Source: image.toString("base64") }) });
    if (start.status !== 202) throw new Error(`document intelligence ${start.status}`);
    const op = start.headers.get("operation-location")!;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const r = await fetch(op, { headers: { Authorization: h.Authorization } });
      const j = (await r.json()) as { status: string; analyzeResult?: { tables?: { cells: { rowIndex: number; columnIndex: number; content: string }[] }[] } };
      if (j.status === "succeeded") return labItemsFromTables(j.analyzeResult?.tables ?? []);
      if (j.status === "failed") throw new Error("document intelligence failed");
    }
    throw new Error("document intelligence timed out");
  }
}

let reader: LabReader | undefined;
export const labReader = (): LabReader => (reader ??= new AzureLabReader());
export const setLabReader = (r: LabReader | undefined) => void (reader = r);
