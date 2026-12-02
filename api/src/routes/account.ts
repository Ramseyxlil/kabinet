import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db, type Db } from "../lib/db.js";
import { exportHousehold } from "../lib/export.js";
import { HttpError, member, requireMember } from "../auth.js";
import { checkOtp } from "./auth.js";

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
  // v1.1.0: diary, readings and clinic links go now; family rows end at once (an owner hands over).
  await d.diaryEntry.updateMany({ where: { householdId, deletedAt: null }, data: { deletedAt: now } });
  await d.reading.updateMany({ where: { householdId, deletedAt: null }, data: { deletedAt: now } });
  await d.clinicShare.updateMany({ where: { householdId, revokedAt: null }, data: { revokedAt: now } });
  await d.fastingPlan.updateMany({ where: { householdId, revertedAt: null }, data: { revertedAt: now } });
  const rows = await d.familyMember.findMany({ where: { householdId, leftAt: null } });
  for (const r of rows) {
    if (r.role === "owner") {
      const next = (await d.familyMember.findMany({ where: { familyId: r.familyId, leftAt: null }, orderBy: { joinedAt: "asc" } })).find((x) => x.householdId !== householdId && x.memberId && (x.role === "caregiver" || x.role === "member"));
      if (next) {
        await d.familyMember.update({ where: { id: next.id }, data: { role: "owner" } });
        await d.family.update({ where: { id: r.familyId }, data: { ownerMemberId: next.memberId! } });
      } else {
        await d.familyMember.updateMany({ where: { familyId: r.familyId, leftAt: null }, data: { leftAt: now } });
        await d.family.update({ where: { id: r.familyId }, data: { deletedAt: now } });
      }
    }
  }
  await d.familyMember.updateMany({ where: { householdId, leftAt: null }, data: { leftAt: now } });
}

export async function accountRoutes(app: FastifyInstance) {
  /** SHIELD's temporary restrictions on this account: the reason, when it ends, and the appeal. */
  app.get("/api/account/restrictions", { preHandler: requireMember }, async (req) => {
    const c = member(req);
    const rows = await db().restriction.findMany({ where: { memberId: c.sub, liftedAt: null, until: { gt: new Date() } }, orderBy: { createdAt: "desc" } });
    return { restrictions: rows.map((r) => ({ id: r.id, kind: r.kind, reason: r.reason, until: r.until, appealStatus: r.appealStatus })) };
  });

  app.post("/api/account/restrictions/:id/appeal", { preHandler: requireMember, config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req) => {
    const c = member(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const b = z.object({ text: z.string().trim().min(5).max(2000) }).parse(req.body);
    const d = db();
    const r = await d.restriction.findFirst({ where: { id, memberId: c.sub, liftedAt: null } });
    if (!r) throw new HttpError(404, "restriction_not_found");
    if (r.appealStatus) throw new HttpError(409, "already_appealed", "You already appealed. We will reply soon.");
    await d.restriction.update({ where: { id }, data: { appealText: b.text, appealStatus: "pending" } });
    return { ok: true };
  });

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

  app.get("/api/account/export", { preHandler: requireMember }, async (req) => exportHousehold(db(), member(req).hh));

  /** Queues a zip export. The privacy agent builds it within the hour and emails a 72-hour link. */
  app.post("/api/account/export-request", { preHandler: requireMember }, async (req) => {
    const c = member(req);
    const pending = await db().exportRequest.findFirst({ where: { householdId: c.hh, status: "pending" } });
    const r = pending ?? (await db().exportRequest.create({ data: { householdId: c.hh, memberId: c.sub } }));
    return { ok: true, requestId: r.id, message: "We will email you a download link within the hour." };
  });
}
