import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { decryptField, decryptJson } from "../lib/crypto.js";
import { db, type Db } from "../lib/db.js";
import { pj } from "../lib/json.js";
import { HttpError, member, requireMember } from "../auth.js";
import { checkOtp } from "./auth.js";
import { toPersonOut } from "../services/persons.js";

/** Soft-deletes a household now. The purge job removes rows and photos within 24 hours. */
export async function softDeleteHousehold(d: Db, householdId: string): Promise<void> {
  const now = new Date();
  await d.household.update({ where: { id: householdId }, data: { deletedAt: now } });
  const members = await d.member.findMany({ where: { householdId } });
  for (const m of members) {
    await d.member.update({ where: { id: m.id }, data: { deletedAt: now, identityHash: `deleted:${m.id}` } });
    await d.refreshToken.updateMany({ where: { memberId: m.id, revokedAt: null }, data: { revokedAt: now } });
  }
  await d.person.updateMany({ where: { householdId, deletedAt: null }, data: { deletedAt: now } });
  await d.pack.updateMany({ where: { householdId, deletedAt: null }, data: { deletedAt: now } });
  await d.document.updateMany({ where: { householdId, deletedAt: null }, data: { deletedAt: now } });
}

export async function accountRoutes(app: FastifyInstance) {
  app.post("/api/account/delete", { preHandler: requireMember }, async (req) => {
    const c = member(req);
    const d = db();
    const m = await d.member.findUnique({ where: { id: c.sub } });
    if (!m) throw new HttpError(404, "member_not_found");
    const r = await d.deletionRequest.create({ data: { householdId: c.hh, identityHash: m.identityHash, source: "app", softDeletedAt: new Date() } });
    await softDeleteHousehold(d, c.hh);
    return { ok: true, requestId: r.id, message: "Your household data is deleted from the app now and fully erased within 24 hours." };
  });

  /** Web flow for Google Play's account deletion requirement. Same OTP as the app. */
  app.post("/api/account/delete-web", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const body = z.object({ channel: z.enum(["email", "sms"]), identity: z.string().min(3).max(200), code: z.string().regex(/^\d{6}$/) }).parse(req.body);
    const { idHash } = await checkOtp(body.channel, body.identity, body.code, "delete");
    const d = db();
    const m = await d.member.findUnique({ where: { identityHash: idHash } });
    if (!m || m.deletedAt) {
      const r = await d.deletionRequest.create({ data: { identityHash: idHash, source: "web", status: "no_account" } });
      return { ok: true, requestId: r.id, message: "We found no account for that address. Nothing is stored for it." };
    }
    const r = await d.deletionRequest.create({ data: { householdId: m.householdId, identityHash: idHash, source: "web", softDeletedAt: new Date() } });
    await softDeleteHousehold(d, m.householdId);
    return { ok: true, requestId: r.id, message: "Your account and household data are deleted now and fully erased within 24 hours." };
  });

  app.get("/api/account/export", { preHandler: requireMember }, async (req) => {
    const c = member(req);
    const d = db();
    const members = await d.member.findMany({ where: { householdId: c.hh, deletedAt: null } });
    const persons = await d.person.findMany({ where: { householdId: c.hh, deletedAt: null } });
    const packs = await d.pack.findMany({ where: { householdId: c.hh, deletedAt: null } });
    const schedules = await d.schedule.findMany({ where: { packId: { in: packs.map((p) => p.id) } } });
    const events = await d.event.findMany({ where: { householdId: c.hh }, orderBy: { createdAt: "desc" }, take: 5000 });
    const consents = await d.consent.findMany({ where: { householdId: c.hh } });
    const snaps = await d.snap.findMany({ where: { householdId: c.hh }, orderBy: { createdAt: "desc" }, take: 1000 });
    const docs = await d.document.findMany({ where: { householdId: c.hh, deletedAt: null } });
    return {
      exportedAt: new Date().toISOString(),
      householdId: c.hh,
      members: await Promise.all(members.map(async (m) => ({ id: m.id, identity: await decryptField(m.identityEnc), channel: m.channel, role: m.role, lang: m.lang, createdAt: m.createdAt }))),
      persons: await Promise.all(persons.map(toPersonOut)),
      packs: packs.map((p) => ({ ...p, ingredients: pj(p.ingredients, []), verdictReasons: pj(p.verdictReasons, []), photoPaths: undefined })),
      schedules: schedules.map((s) => ({ ...s, times: pj(s.times, []) })),
      consents,
      checks: snaps.map((s) => ({ id: s.id, createdAt: s.createdAt, fields: pj(s.confirmed ?? s.extracted, null), verdict: s.verdict })),
      documents: await Promise.all(docs.map(async (x) => ({ id: x.id, createdAt: x.createdAt, items: x.extractedEnc ? await decryptJson(x.extractedEnc) : null }))),
      events: events.map((e) => ({ type: e.type, props: pj(e.props, {}), at: e.createdAt })),
    };
  });
}
