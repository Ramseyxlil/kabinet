import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db } from "../lib/db.js";
import { HttpError, member, requireMember } from "../auth.js";
import { encryptHealth, requireConsent, toPersonOut } from "../services/persons.js";
import type { HealthProfile } from "../rules/engine.js";
import { Health } from "./persons.js";

// A guest signs up: everything kept on the phone moves into the new account in one request.
// The request is safe to repeat. People are matched by the phone's local id (importKey); packs by
// the snap they came from (one snap makes one pack); doses by pack and time. Nothing is deleted on
// the phone until this answers, so a failure part way loses nothing.

const GuestPerson = z.object({ localId: z.string().min(1).max(100), displayName: z.string().min(1).max(80), health: Health });
const GuestPack = z.object({
  localId: z.string().min(1).max(100),
  snapId: z.string().uuid(),
  personLocalId: z.string().max(100).nullable().optional(),
  times: z.array(z.string().regex(/^\d{2}:\d{2}$/)).max(8).default([]),
  scheduleSource: z.string().max(1000).nullable().optional(),
  checkinEnabled: z.boolean().default(false),
  expiryReminder: z.boolean().default(true),
  status: z.enum(["active", "finished", "stopped"]).default("active"),
});
const GuestDose = z.object({ packLocalId: z.string().max(100), scheduledFor: z.string().datetime({ offset: true }), action: z.enum(["taken", "missed", "snoozed"]) });
export const GuestImport = z.object({
  persons: z.array(GuestPerson).max(50).default([]),
  packs: z.array(GuestPack).max(500).default([]),
  doses: z.array(GuestDose).max(5000).default([]),
});

export async function guestImportRoutes(app: FastifyInstance) {
  app.post("/api/account/import-guest", { preHandler: requireMember }, async (req) => {
    const c = member(req);
    const body = GuestImport.parse(req.body);
    const d = db();
    if (body.persons.length) await requireConsent(d, c.hh);

    const personIds: Record<string, string> = {};
    for (const p of body.persons) {
      const existing = await d.person.findFirst({ where: { householdId: c.hh, importKey: p.localId, deletedAt: null } });
      const row = existing ?? (await d.person.create({ data: { householdId: c.hh, displayName: p.displayName, healthEnc: await encryptHealth(p.health as HealthProfile), importKey: p.localId } }));
      personIds[p.localId] = (await toPersonOut(row)).id;
    }

    // Packs and doses go through the normal routes, so every check they make (consent, the snap
    // belongs to this phone, one pack per snap) applies here too.
    const headers: Record<string, string> = { authorization: String(req.headers.authorization ?? "") };
    if (req.deviceId) headers["x-device-id"] = req.deviceId;
    const packIds: Record<string, string> = {};
    const failed: { localId: string; code: string }[] = [];
    for (const k of body.packs) {
      const r = await app.inject({
        method: "POST",
        url: "/api/packs",
        headers,
        payload: {
          snapId: k.snapId,
          personId: k.personLocalId ? (personIds[k.personLocalId] ?? null) : null,
          schedule: k.times.length ? { times: k.times, sourceText: k.scheduleSource ?? null } : null,
          checkinEnabled: k.checkinEnabled,
          expiryReminder: k.expiryReminder,
        },
      });
      if (r.statusCode >= 300) {
        failed.push({ localId: k.localId, code: (r.json() as { code?: string }).code ?? `status_${r.statusCode}` });
        continue;
      }
      const id = (r.json() as { pack: { id: string } }).pack.id;
      packIds[k.localId] = id;
      if (k.status !== "active") await d.pack.update({ where: { id }, data: { status: k.status } });
    }
    let doses = 0;
    for (const dose of body.doses) {
      const packId = packIds[dose.packLocalId];
      if (!packId) continue;
      // Older than the dose route accepts: kept on the phone only (the history view reads the phone).
      if (Math.abs(new Date(dose.scheduledFor).getTime() - Date.now()) > 8 * 86_400_000) continue;
      const r = await app.inject({ method: "POST", url: `/api/packs/${packId}/doses`, headers, payload: { scheduledFor: dose.scheduledFor, action: dose.action } });
      if (r.statusCode < 300) doses++;
    }
    if (failed.length === body.packs.length && body.packs.length > 0) throw new HttpError(409, "import_failed", "We could not move your cabinet. Nothing on your phone was deleted. Try again.");
    return { personIds, packIds, doses, failed };
  });
}
