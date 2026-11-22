import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db } from "../lib/db.js";
import { parsePackDate } from "../lib/dates.js";
import { js, pj } from "../lib/json.js";
import { HttpError, member, requireMember } from "../auth.js";
import { requireConsent, toPersonOut } from "../services/persons.js";
import { courseTypeOf } from "../services/check.js";
import type { Reason } from "../lib/verdict.js";
import { actForHook } from "../services/family.js";
import { recheckPerson } from "../services/clash.js";

const ScheduleIn = z.object({
  times: z.array(z.string().regex(/^\d{2}:\d{2}$/)).min(1).max(8),
  sourceText: z.string().max(1000).nullable().optional(),
  startDate: z.string().datetime().optional(),
  endDate: z.string().datetime().nullable().optional(),
});

const PackIn = z.object({
  snapId: z.string().uuid(),
  personId: z.string().uuid().nullable().optional(),
  schedule: ScheduleIn.nullable().optional(),
  checkinEnabled: z.boolean().default(false),
  expiryReminder: z.boolean().default(true),
});

function packOut(p: Awaited<ReturnType<ReturnType<typeof db>["pack"]["findFirst"]>> & object, schedules: { id: string; times: string; sourceText: string | null; startDate: Date; endDate: Date | null }[] = []) {
  const ingredients = pj<string[]>(p.ingredients, []);
  return {
    id: p.id,
    personId: p.personId,
    productId: p.productId,
    snapId: p.snapId,
    name: p.name,
    ingredients,
    strength: p.strength,
    form: p.form,
    nrn: p.nrn,
    batch: p.batch,
    expiryDate: p.expiryDate,
    verdict: p.verdict,
    reasons: pj<Reason[]>(p.verdictReasons, []),
    status: p.status,
    checkinEnabled: p.checkinEnabled,
    expiryReminder: p.expiryReminder,
    addedAt: p.addedAt,
    addedByMemberId: p.addedByMemberId ?? null,
    packSize: p.packSize ?? null,
    unitsPerDose: p.unitsPerDose ?? null,
    trackByDate: p.trackByDate ?? false,
    courseDays: p.courseDays ?? null,
    courseStartedAt: p.courseStartedAt ?? null,
    clashes: pj<unknown[]>(p.clashes ?? "[]", []),
    courseType: courseTypeOf(ingredients, null),
    schedules: schedules.map((s) => ({ id: s.id, times: pj<string[]>(s.times, []), sourceText: s.sourceText, startDate: s.startDate, endDate: s.endDate })),
  };
}

export async function packRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireMember);
  // Acting for a family member: checked here, after sign-in, before any pack route runs.
  app.addHook("preHandler", async (req) => actForHook(req, db()));

  app.post("/api/packs", async (req) => {
    const c = member(req);
    const body = PackIn.parse(req.body);
    const d = db();
    const snap = await d.snap.findUnique({ where: { id: body.snapId } });
    const deviceOk = snap?.deviceId && snap.deviceId === req.deviceId;
    const own = req.actFor ? req.actFor.ownHousehold : c.hh;
    if (!snap || !(snap.householdId === c.hh || snap.householdId === own || deviceOk)) throw new HttpError(404, "snap_not_found");
    if (req.actFor) {
      if (body.personId && body.personId !== req.actFor.personId) throw new HttpError(404, "person_not_found");
      body.personId = req.actFor.personId;
    }
    if (snap.status !== "confirmed" || !snap.confirmed) throw new HttpError(400, "snap_not_confirmed");
    if (body.personId) {
      await requireConsent(d, c.hh);
      const p = await d.person.findFirst({ where: { id: body.personId, householdId: c.hh, deletedAt: null } });
      if (!p) throw new HttpError(404, "person_not_found");
    }
    // One snap makes one pack: a retry or an offline replay returns the pack already saved.
    const existing = await d.pack.findFirst({ where: { householdId: c.hh, snapId: snap.id, deletedAt: null } });
    if (existing) return { pack: packOut(existing, await d.schedule.findMany({ where: { packId: existing.id } })), existing: true };
    if (!snap.householdId) await d.snap.update({ where: { id: snap.id }, data: { householdId: own, memberId: c.sub } });
    const f = pj<{ name: string | null; activeIngredients: string[]; strength: string | null; form: string | null; nrn: string | null; batch: string | null; expiryDate: string | null; manufactureDate: string | null }>(snap.confirmed, {} as never);
    const pack = await d.pack.create({
      data: {
        householdId: c.hh,
        personId: body.personId ?? null,
        productId: snap.productId,
        snapId: snap.id,
        nrn: snap.nrn,
        name: f.name ?? "Unknown medicine",
        ingredients: js(f.activeIngredients ?? []),
        strength: f.strength,
        form: f.form,
        batch: f.batch,
        expiryDate: parsePackDate(f.expiryDate)?.date ?? null,
        manufactureDate: parsePackDate(f.manufactureDate)?.date ?? null,
        photoPaths: snap.photoPaths,
        verdict: snap.verdict ?? "amber",
        verdictReasons: snap.reasons ?? "[]",
        checkinEnabled: body.checkinEnabled,
        expiryReminder: body.expiryReminder,
        addedByMemberId: req.actFor ? c.sub : null,
      },
    });
    const schedules = [];
    if (body.schedule) {
      schedules.push(
        await d.schedule.create({
          data: {
            packId: pack.id,
            times: js(body.schedule.times),
            sourceText: body.schedule.sourceText ?? null,
            startDate: body.schedule.startDate ? new Date(body.schedule.startDate) : new Date(),
            endDate: body.schedule.endDate ? new Date(body.schedule.endDate) : null,
          },
        }),
      );
    }
    await recheckPerson(d, c.hh, pack.personId).catch(() => undefined);
    const fresh = (await d.pack.findFirst({ where: { id: pack.id } })) ?? pack;
    return { pack: packOut(fresh, schedules) };
  });

  app.get("/api/cabinet", async (req) => {
    const c = member(req);
    const q = z.object({ personId: z.string().uuid().optional() }).parse(req.query);
    const personId = req.actFor ? req.actFor.personId : q.personId;
    const d = db();
    const packs = await d.pack.findMany({ where: { householdId: c.hh, deletedAt: null, ...(personId ? { personId } : {}) }, orderBy: { addedAt: "desc" } });
    const schedules = await d.schedule.findMany({ where: { packId: { in: packs.map((p) => p.id) } } });
    const persons = await d.person.findMany({ where: { householdId: c.hh, deletedAt: null, ...(req.actFor ? { id: req.actFor.personId } : {}) }, orderBy: { createdAt: "asc" } });
    const unseen = req.actFor ? 0 : await d.alertMatch.count({ where: { householdId: c.hh, seenAt: null } });
    return {
      packs: packs.map((p) => packOut(p, schedules.filter((s) => s.packId === p.id))),
      persons: await Promise.all(persons.map(toPersonOut)),
      unseenAlerts: unseen,
    };
  });

  app.get("/api/packs/:id", async (req) => {
    const c = member(req);
    const { id } = req.params as { id: string };
    const d = db();
    const p = await d.pack.findFirst({ where: { id, householdId: c.hh, deletedAt: null } });
    if (!p) throw new HttpError(404, "pack_not_found");
    const schedules = await d.schedule.findMany({ where: { packId: id } });
    const matches = await d.alertMatch.findMany({ where: { packId: id }, include: { alert: { select: { id: true, title: true, sourceUrl: true, publishedAt: true, alertType: true } } } });
    return { pack: packOut(p, schedules), alerts: matches.map((m) => ({ ...m.alert, matchedOn: m.matchedOn, matchId: m.id })) };
  });

  app.patch("/api/packs/:id", async (req) => {
    const c = member(req);
    const { id } = req.params as { id: string };
    const body = z
      .object({
        status: z.enum(["active", "finished", "stopped"]).optional(),
        personId: z.string().uuid().nullable().optional(),
        checkinEnabled: z.boolean().optional(),
        expiryReminder: z.boolean().optional(),
        schedule: ScheduleIn.nullable().optional(),
        packSize: z.number().int().min(1).max(5000).nullable().optional(),
        unitsPerDose: z.number().min(0.25).max(100).nullable().optional(),
        trackByDate: z.boolean().optional(),
        courseDays: z.number().int().min(1).max(60).nullable().optional(),
        courseStartedAt: z.string().datetime({ offset: true }).nullable().optional(),
      })
      .parse(req.body);
    if (req.actFor && body.personId !== undefined && body.personId !== req.actFor.personId) throw new HttpError(403, "not_allowed_for_others");
    const d = db();
    const p = await d.pack.findFirst({ where: { id, householdId: c.hh, deletedAt: null } });
    if (!p) throw new HttpError(404, "pack_not_found");
    if (body.personId) {
      await requireConsent(d, c.hh);
      if (!(await d.person.findFirst({ where: { id: body.personId, householdId: c.hh, deletedAt: null } }))) throw new HttpError(404, "person_not_found");
    }
    const updated = await d.pack.update({
      where: { id },
      data: {
        ...(body.status ? { status: body.status } : {}),
        ...(body.personId !== undefined ? { personId: body.personId } : {}),
        ...(body.checkinEnabled !== undefined ? { checkinEnabled: body.checkinEnabled } : {}),
        ...(body.expiryReminder !== undefined ? { expiryReminder: body.expiryReminder } : {}),
        ...(body.packSize !== undefined ? { packSize: body.packSize } : {}),
        ...(body.unitsPerDose !== undefined ? { unitsPerDose: body.unitsPerDose } : {}),
        ...(body.trackByDate !== undefined ? { trackByDate: body.trackByDate } : {}),
        ...(body.courseDays !== undefined ? { courseDays: body.courseDays } : {}),
        ...(body.courseStartedAt !== undefined ? { courseStartedAt: body.courseStartedAt ? new Date(body.courseStartedAt) : null } : {}),
      },
    });
    if (body.status || body.personId !== undefined) {
      await recheckPerson(d, c.hh, p.personId).catch(() => undefined);
      if (body.personId && body.personId !== p.personId) await recheckPerson(d, c.hh, body.personId).catch(() => undefined);
    }
    if (body.schedule !== undefined) {
      await d.schedule.deleteMany({ where: { packId: id } });
      if (body.schedule) {
        await d.schedule.create({
          data: { packId: id, times: js(body.schedule.times), sourceText: body.schedule.sourceText ?? null, startDate: body.schedule.startDate ? new Date(body.schedule.startDate) : new Date(), endDate: body.schedule.endDate ? new Date(body.schedule.endDate) : null },
        });
      }
    }
    const schedules = await d.schedule.findMany({ where: { packId: id } });
    const fresh = (await d.pack.findFirst({ where: { id } })) ?? updated;
    return { pack: packOut(fresh, schedules) };
  });

  // ---- Dose log: taken, missed or snoozed, one row per reminder slot ----
  const DoseIn = z.object({ scheduledFor: z.string().datetime({ offset: true }), action: z.enum(["taken", "missed", "snoozed", "undo"]) });

  app.post("/api/packs/:id/doses", async (req) => {
    const c = member(req);
    const { id } = req.params as { id: string };
    const body = DoseIn.parse(req.body);
    const d = db();
    const p = await d.pack.findFirst({ where: { id, householdId: c.hh, deletedAt: null }, select: { id: true } });
    if (!p) throw new HttpError(404, "pack_not_found");
    const scheduledFor = new Date(body.scheduledFor);
    if (Math.abs(scheduledFor.getTime() - Date.now()) > 8 * 86_400_000) throw new HttpError(422, "invalid_time", "That dose time is too far from today.");
    if (body.action === "undo") {
      await d.doseLog.deleteMany({ where: { packId: id, scheduledFor } });
      return { dose: null };
    }
    const dose = await d.doseLog.upsert({
      where: { packId_scheduledFor: { packId: id, scheduledFor } },
      create: { packId: id, householdId: c.hh, scheduledFor, action: body.action, byMemberId: c.sub },
      // A dose already marked taken stays taken; snooze or missed never overwrite it.
      update: body.action === "taken" ? { action: "taken", byMemberId: c.sub, at: new Date() } : {},
    });
    return { dose: { packId: dose.packId, scheduledFor: dose.scheduledFor, action: dose.action, at: dose.at } };
  });

  app.get("/api/doses", async (req) => {
    const c = member(req);
    const q = z.object({ since: z.string().datetime({ offset: true }).optional() }).parse(req.query);
    const since = q.since ? new Date(q.since) : new Date(Date.now() - 2 * 86_400_000);
    let rows = await db().doseLog.findMany({ where: { householdId: c.hh, scheduledFor: { gte: since } }, orderBy: { scheduledFor: "asc" }, take: 2000 });
    if (req.actFor) {
      const mine = await db().pack.findMany({ where: { householdId: c.hh, personId: req.actFor.personId }, select: { id: true } });
      rows = rows.filter((r) => mine.some((m) => m.id === r.packId));
    }
    return { doses: rows.map((r) => ({ packId: r.packId, scheduledFor: r.scheduledFor, action: r.action, at: r.at })) };
  });

  app.delete("/api/packs/:id", async (req) => {
    const c = member(req);
    const { id } = req.params as { id: string };
    const r = await db().pack.updateMany({ where: { id, householdId: c.hh, deletedAt: null }, data: { deletedAt: new Date(), status: "stopped" } });
    if (!r.count) throw new HttpError(404, "pack_not_found");
    return { ok: true };
  });
}
