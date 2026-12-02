import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { fixedLimits } from "../lib/config.js";
import { db } from "../lib/db.js";
import { pj } from "../lib/json.js";
import { HttpError, member, requireMember } from "../auth.js";
import { AGE_BANDS, encryptHealth, requireConsent, toPersonOut } from "../services/persons.js";
import type { HealthProfile } from "../rules/engine.js";
import { recheckPerson } from "../services/clash.js";

export const Health = z.object({
  ageBand: z.enum(AGE_BANDS).nullable().optional(),
  sex: z.enum(["female", "male", "other"]).nullable().optional(),
  weightKg: z.number().min(1).max(300).nullable().optional(),
  pregnant: z.boolean().optional(),
  breastfeeding: z.boolean().optional(),
  allergies: z.array(z.string().min(1).max(60)).max(30).optional(),
  conditions: z.array(z.string().min(1).max(80)).max(30).optional(),
  g6pd: z.enum(["normal", "deficient", "unknown"]).nullable().optional(),
  genotype: z.enum(["AA", "AS", "SS", "AC", "SC", "unknown"]).nullable().optional(),
  emergencyContact: z.object({ name: z.string().min(1).max(80), phone: z.string().min(5).max(20) }).nullable().optional(),
  /** For a child, the immunisation schedule counts from this (YYYY-MM-DD). */
  birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});
const PersonIn = z.object({ displayName: z.string().min(1).max(80), health: Health.default({}) });

export async function personRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireMember);

  app.post("/api/consent", async (req) => {
    const c = member(req);
    const body = z.object({ scope: z.literal("health_data").default("health_data"), version: z.string().max(20).default(fixedLimits.consentVersion), granted: z.boolean() }).parse(req.body);
    const d = db();
    if (!body.granted) {
      await d.consent.updateMany({ where: { householdId: c.hh, scope: body.scope, withdrawnAt: null }, data: { withdrawnAt: new Date() } });
      return { ok: true, hasConsent: false };
    }
    await d.consent.create({ data: { memberId: c.sub, householdId: c.hh, scope: body.scope, version: body.version } });
    return { ok: true, hasConsent: true };
  });

  app.get("/api/consent", async (req) => {
    const rows = await db().consent.findMany({ where: { householdId: member(req).hh }, orderBy: { grantedAt: "desc" } });
    return { consents: rows };
  });

  app.get("/api/persons", async (req) => {
    const rows = await db().person.findMany({ where: { householdId: member(req).hh, deletedAt: null }, orderBy: { createdAt: "asc" } });
    return { persons: await Promise.all(rows.map(toPersonOut)) };
  });

  app.get("/api/persons/:id", async (req) => {
    const { id } = req.params as { id: string };
    const d = db();
    const p = await d.person.findFirst({ where: { id, householdId: member(req).hh, deletedAt: null } });
    if (!p) throw new HttpError(404, "person_not_found");
    const packs = await d.pack.findMany({ where: { personId: id, deletedAt: null }, orderBy: { addedAt: "desc" } });
    const events = await d.event.findMany({ where: { householdId: member(req).hh, props: { contains: id } }, orderBy: { createdAt: "desc" }, take: 50 });
    return {
      person: await toPersonOut(p),
      packs: packs.map((k) => ({ id: k.id, name: k.name, verdict: k.verdict, status: k.status, expiryDate: k.expiryDate, addedAt: k.addedAt })),
      history: events.map((e) => ({ type: e.type, props: pj(e.props, {}), at: e.createdAt })),
    };
  });

  app.post("/api/persons", async (req) => {
    const c = member(req);
    const body = PersonIn.parse(req.body);
    const d = db();
    await requireConsent(d, c.hh);
    const count = await d.person.count({ where: { householdId: c.hh, deletedAt: null } });
    // The review and test account is shared by every emulator job, so it gets more room.
    const reviewer = (await d.member.findUnique({ where: { id: c.sub }, select: { isReviewer: true } }))?.isReviewer === true;
    if (count >= (reviewer ? 200 : 20)) throw new HttpError(400, "too_many_people");
    const p = await d.person.create({ data: { householdId: c.hh, displayName: body.displayName, healthEnc: await encryptHealth(body.health as HealthProfile) } });
    return { person: await toPersonOut(p) };
  });

  app.patch("/api/persons/:id", async (req) => {
    const c = member(req);
    const { id } = req.params as { id: string };
    const body = PersonIn.partial().parse(req.body);
    const d = db();
    await requireConsent(d, c.hh);
    const p = await d.person.findFirst({ where: { id, householdId: c.hh, deletedAt: null } });
    if (!p) throw new HttpError(404, "person_not_found");
    const current = (await toPersonOut(p)).health;
    const updated = await d.person.update({
      where: { id },
      data: { displayName: body.displayName ?? p.displayName, ...(body.health ? { healthEnc: await encryptHealth({ ...current, ...body.health } as HealthProfile) } : {}) },
    });
    // Clash watch: new health details can make an existing pack a problem.
    if (body.health) await recheckPerson(d, c.hh, id).catch(() => undefined);
    return { person: await toPersonOut(updated) };
  });

  app.delete("/api/persons/:id", async (req) => {
    const c = member(req);
    const { id } = req.params as { id: string };
    const d = db();
    const p = await d.person.findFirst({ where: { id, householdId: c.hh, deletedAt: null } });
    if (!p) throw new HttpError(404, "person_not_found");
    await d.person.update({ where: { id }, data: { deletedAt: new Date(), healthEnc: await encryptHealth({}) } });
    await d.pack.updateMany({ where: { personId: id }, data: { personId: null } });
    return { ok: true };
  });
}
