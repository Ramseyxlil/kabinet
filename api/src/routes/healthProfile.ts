import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { db, type Db } from "../lib/db.js";
import { pj } from "../lib/json.js";
import { decryptField, decryptJson, encryptField, encryptJson } from "../lib/crypto.js";
import { flagOn, getControls, type Feature } from "../lib/appControls.js";
import { HttpError, member, requireMember } from "../auth.js";
import { requireConsent, toPersonOut } from "../services/persons.js";
import { fhirBundle, IMMUNISATION_SOURCE, immunisationStatus, labReader, vaccineKeys } from "../services/healthProfile.js";

// The health profile of one person: a timeline, lab results read with Document Intelligence and
// confirmed field by field, the immunisation schedule (behind its flag until approved), and export
// as FHIR R4. Everything is health data: consent first, encrypted, never logged.

async function on(req: FastifyRequest, d: Db, f: Feature) {
  const c = await getControls(d);
  if (!flagOn(f, c.features[f], { memberId: req.member?.sub ?? null, deviceId: req.deviceId ?? null, appVersion: String(req.headers["x-app-version"] ?? "") || null })) throw new HttpError(503, "feature_off", c.features[f].message.en);
}

async function personOf(req: FastifyRequest, d: Db) {
  const c = member(req);
  const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
  await requireConsent(d, c.hh);
  const p = await d.person.findFirst({ where: { id, householdId: c.hh, deletedAt: null } });
  if (!p) throw new HttpError(404, "person_not_found");
  return { c, p: await toPersonOut(p) };
}

const LabIn = z.object({
  takenAt: z.string().datetime({ offset: true }),
  title: z.string().max(120).optional(),
  items: z.array(z.object({ name: z.string().min(1).max(120), value: z.string().min(1).max(60), unit: z.string().max(30).nullable().optional(), range: z.string().max(60).nullable().optional() })).min(1).max(80),
});

type TimelineItem = { kind: string; at: string; id: string; data: unknown; familyShared?: boolean };

/**
 * One person's timeline. With `familyView`, a carer sees only what the person shared: lab results
 * shared one by one, and no documents (those stay with the person).
 */
export async function buildTimeline(d: Db, householdId: string, personId: string, familyView = false): Promise<TimelineItem[]> {
  const where = { householdId, personId, deletedAt: null };
  const [packs, readings, labs, docs, imms] = await Promise.all([
    d.pack.findMany({ where }),
    d.reading.findMany({ where }),
    d.labResult.findMany({ where: familyView ? { ...where, familyShared: true } : where }),
    familyView ? Promise.resolve([]) : d.document.findMany({ where: { householdId, personId } }).catch(() => [] as { id: string; createdAt: Date; kind?: string }[]),
    d.immunisation.findMany({ where }),
  ]);
  const items: TimelineItem[] = [];
  for (const k of packs) items.push({ kind: "medicine", at: k.addedAt.toISOString(), id: k.id, data: { name: k.name, status: k.status, verdict: k.verdict } });
  for (const r2 of readings) items.push({ kind: "reading", at: r2.at.toISOString(), id: r2.id, data: { kind: r2.kind, values: await decryptJson<Record<string, number>>(r2.valuesEnc) } });
  for (const l of labs) items.push({ kind: "lab", at: l.takenAt.toISOString(), id: l.id, data: await decryptJson(l.dataEnc), familyShared: Boolean(l.familyShared) });
  for (const doc of docs as { id: string; createdAt: Date; kind?: string }[]) items.push({ kind: "document", at: doc.createdAt.toISOString(), id: doc.id, data: { kind: doc.kind ?? "document" } });
  for (const m of imms) items.push({ kind: "immunisation", at: m.givenAt.toISOString(), id: m.id, data: { vaccineKey: m.vaccineKey, place: familyView ? null : m.placeEnc ? await decryptField(m.placeEnc) : null } });
  items.sort((a, b) => b.at.localeCompare(a.at));
  return items;
}

export async function healthProfileRoutes(app: FastifyInstance) {
  app.register(async (r) => {
    r.addHook("preHandler", requireMember);

    r.get("/api/persons/:id/timeline", async (req) => {
      const d = db();
      await on(req, d, "health_profile");
      const { c, p } = await personOf(req, d);
      const items = await buildTimeline(d, c.hh, p.id);
      return { person: p, conditions: p.health.conditions ?? [], allergies: p.health.allergies ?? [], items };
    });

    // Reads a lab report photo. Nothing is stored here: the person confirms every field first.
    r.post("/api/persons/:id/lab-results/read", async (req) => {
      const d = db();
      await on(req, d, "health_profile");
      await personOf(req, d);
      const file = await req.file();
      if (!file) throw new HttpError(400, "photo_required");
      const buf = await file.toBuffer();
      const items = await labReader().read(buf, file.mimetype);
      return { items, note: "Check every value against the report. Unclear values are marked. Kabinet does not interpret results." };
    });

    r.post("/api/persons/:id/lab-results", async (req) => {
      const d = db();
      await on(req, d, "health_profile");
      const { c, p } = await personOf(req, d);
      const b = LabIn.parse(req.body);
      const row = await d.labResult.create({ data: { householdId: c.hh, personId: p.id, takenAt: new Date(b.takenAt), dataEnc: await encryptJson({ title: b.title ?? null, items: b.items }) } });
      return { id: row.id };
    });

    r.delete("/api/lab-results/:labId", async (req) => {
      const c = member(req);
      const { labId } = z.object({ labId: z.string().uuid() }).parse(req.params);
      const d = db();
      const row = await d.labResult.findFirst({ where: { id: labId, householdId: c.hh, deletedAt: null } });
      if (!row) throw new HttpError(404, "lab_not_found");
      await d.labResult.update({ where: { id: labId }, data: { deletedAt: new Date() } });
      return { ok: true };
    });

    // Per-item sharing: the person decides, result by result, what their family carers see.
    r.patch("/api/lab-results/:labId", async (req) => {
      const c = member(req);
      const { labId } = z.object({ labId: z.string().uuid() }).parse(req.params);
      const b = z.object({ familyShared: z.boolean() }).parse(req.body);
      const d = db();
      const row = await d.labResult.findFirst({ where: { id: labId, householdId: c.hh, deletedAt: null } });
      if (!row) throw new HttpError(404, "lab_not_found");
      await d.labResult.update({ where: { id: labId }, data: { familyShared: b.familyShared } });
      await d.auditLog.create({ data: { actor: c.sub, action: b.familyShared ? "lab.share" : "lab.unshare", target: labId } });
      return { ok: true };
    });

    r.get("/api/persons/:id/immunisations", async (req) => {
      const d = db();
      await on(req, d, "immunisation");
      const { c, p } = await personOf(req, d);
      if (!p.health.birthDate) return { needsBirthDate: true, schedule: [], source: IMMUNISATION_SOURCE };
      const given = await d.immunisation.findMany({ where: { householdId: c.hh, personId: p.id, deletedAt: null } });
      return { needsBirthDate: false, schedule: immunisationStatus(new Date(p.health.birthDate), p.health.sex, given), source: IMMUNISATION_SOURCE };
    });

    r.post("/api/persons/:id/immunisations", async (req) => {
      const d = db();
      await on(req, d, "immunisation");
      const { c, p } = await personOf(req, d);
      const b = z.object({ vaccineKey: z.string().refine((k) => vaccineKeys.has(k), "unknown vaccine"), givenAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), place: z.string().max(200).optional() }).parse(req.body);
      const row = await d.immunisation.create({ data: { householdId: c.hh, personId: p.id, vaccineKey: b.vaccineKey, givenAt: new Date(`${b.givenAt}T12:00:00Z`), placeEnc: b.place ? await encryptField(b.place) : null } });
      return { id: row.id };
    });

    // Export as FHIR R4 JSON (Patient, AllergyIntolerance, Condition, MedicationStatement, Immunization, Observation).
    r.get("/api/persons/:id/fhir", async (req, reply) => {
      const d = db();
      await on(req, d, "health_profile");
      const { c, p } = await personOf(req, d);
      const [packs, readings, labs, imms] = await Promise.all([
        d.pack.findMany({ where: { householdId: c.hh, personId: p.id, deletedAt: null } }),
        d.reading.findMany({ where: { householdId: c.hh, personId: p.id, deletedAt: null } }),
        d.labResult.findMany({ where: { householdId: c.hh, personId: p.id, deletedAt: null } }),
        d.immunisation.findMany({ where: { householdId: c.hh, personId: p.id, deletedAt: null } }),
      ]);
      const bundle = fhirBundle(
        p as never,
        packs.map((k) => ({ id: k.id, name: k.name, status: k.status, ingredients: pj<string[]>(k.ingredients, []), addedAt: k.addedAt })),
        await Promise.all(readings.map(async (x) => ({ id: x.id, kind: x.kind, at: x.at, values: await decryptJson<Record<string, number>>(x.valuesEnc) }))),
        await Promise.all(labs.map(async (l) => ({ id: l.id, takenAt: l.takenAt, data: await decryptJson<{ title?: string; items: { name: string; value: string; unit?: string | null; range?: string | null }[] }>(l.dataEnc) }))),
        imms.map((m) => ({ id: m.id, vaccineKey: m.vaccineKey, givenAt: m.givenAt })),
      );
      await d.auditLog.create({ data: { actor: c.sub, action: "health_export_fhir", target: p.id } });
      return reply.header("content-type", "application/fhir+json").send(bundle);
    });
  });
}
