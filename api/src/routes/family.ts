// Family Care: families, invites, dependants, sharing, caregiver views and the emergency card.
// Permissions are in services/family.ts and docs/FAMILY_CARE.md.
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { db } from "../lib/db.js";
import { js, pj } from "../lib/json.js";
import { randomToken, sha256 } from "../lib/crypto.js";
import { HttpError, member, requireMember } from "../auth.js";
import { encryptHealth, requireConsent, toPersonOut } from "../services/persons.js";
import { buildTimeline } from "./healthProfile.js";
import { activeRestriction } from "../agents/workers.js";
import {
  MAX_FAMILIES_PER_ACCOUNT, MAX_PEOPLE, SHARE_ITEMS, can, isCarer, myFamilies, myRow, requireCan, requireFeature, shareOf, targetRow,
  type FamilyMemberRow, type Share,
} from "../services/family.js";
import { familyCoverage, grantLaunchFree } from "../services/entitlements.js";
import type { HealthProfile } from "../rules/engine.js";
import { decryptField, decryptJson } from "../lib/crypto.js";

const INVITE_DAYS = 7;
const ShareIn = z.object(Object.fromEntries(SHARE_ITEMS.map((k) => [k, z.boolean().optional()])) as Record<(typeof SHARE_ITEMS)[number], z.ZodOptional<z.ZodBoolean>>);
const Window = z.union([z.literal(0), z.literal(30), z.literal(60), z.literal(120)]);

function rowOut(r: FamilyMemberRow, viewer: FamilyMemberRow) {
  return {
    id: r.id,
    role: r.role,
    displayName: r.displayName,
    isMe: r.id === viewer.id,
    hasAccount: !!r.memberId,
    // Others see what this person shares with them; nobody sees anyone's account details.
    share: r.id === viewer.id || isCarer(viewer.role) ? shareOf(r) : {},
    canSee: Object.fromEntries(SHARE_ITEMS.map((k) => [k, can(viewer, r, k)])),
    missedWindowMin: r.missedWindowMin,
    secondWindowMin: r.secondWindowMin,
    missedChainOn: !!r.missedConsentAt && r.missedWindowMin > 0,
    joinedAt: r.joinedAt,
  };
}

async function familyOut(familyId: string, viewer: FamilyMemberRow) {
  const d = db();
  const fam = await d.family.findFirst({ where: { id: familyId, deletedAt: null } });
  if (!fam) throw new HttpError(404, "family_not_found");
  const rows = (await d.familyMember.findMany({ where: { familyId, leftAt: null }, orderBy: { joinedAt: "asc" } })) as FamilyMemberRow[];
  return { id: fam.id, name: fam.name, myRole: viewer.role, myId: viewer.id, people: rows.map((r) => rowOut(r, viewer)), coverage: await familyCoverage(d, familyId) };
}

async function audit(actor: string, action: string, target: string) {
  await db().auditLog.create({ data: { actor: `member:${actor}`, action, target } }).catch(() => undefined);
}

export async function familyRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireMember);
  app.addHook("preHandler", async (req) => {
    // Joining checks the flag too; reading your own families works so you can always leave.
    if (req.method !== "GET" && !req.url.includes("/leave")) await requireFeature(req, db(), "family_care");
  });

  app.get("/api/families", async (req) => {
    const c = member(req);
    const rows = await myFamilies(db(), c.sub);
    return { families: await Promise.all(rows.map((r) => familyOut(r.familyId, r))) };
  });

  app.get("/api/families/:id", async (req) => {
    const c = member(req);
    const { id } = req.params as { id: string };
    return { family: await familyOut(id, await myRow(db(), id, c.sub)) };
  });

  app.post("/api/families", async (req) => {
    const c = member(req);
    const body = z.object({ name: z.string().trim().min(1).max(80), displayName: z.string().trim().min(1).max(80), personId: z.string().uuid().nullable().optional() }).parse(req.body);
    const d = db();
    if ((await myFamilies(d, c.sub)).length >= MAX_FAMILIES_PER_ACCOUNT) throw new HttpError(409, "too_many_families", "You can be in up to 2 families.");
    if (body.personId && !(await d.person.findFirst({ where: { id: body.personId, householdId: c.hh, deletedAt: null } }))) throw new HttpError(404, "person_not_found");
    const fam = await d.family.create({ data: { name: body.name, ownerMemberId: c.sub } });
    const me = (await d.familyMember.create({ data: { familyId: fam.id, role: "owner", memberId: c.sub, householdId: c.hh, personId: body.personId ?? null, displayName: body.displayName } })) as FamilyMemberRow;
    await grantLaunchFree(d, fam.id);
    await audit(c.sub, "family.create", fam.id);
    return { family: await familyOut(fam.id, me) };
  });

  app.patch("/api/families/:id", async (req) => {
    const c = member(req);
    const { id } = req.params as { id: string };
    const body = z.object({ name: z.string().trim().min(1).max(80) }).parse(req.body);
    const d = db();
    const me = await myRow(d, id, c.sub);
    if (me.role !== "owner") throw new HttpError(403, "owner_only");
    await d.family.update({ where: { id }, data: { name: body.name } });
    return { family: await familyOut(id, me) };
  });

  app.delete("/api/families/:id", async (req) => {
    const c = member(req);
    const { id } = req.params as { id: string };
    const d = db();
    const me = await myRow(d, id, c.sub);
    if (me.role !== "owner") throw new HttpError(403, "owner_only");
    const now = new Date();
    await d.familyMember.updateMany({ where: { familyId: id, leftAt: null }, data: { leftAt: now } });
    await d.familyInvite.updateMany({ where: { familyId: id, usedAt: null }, data: { expiresAt: now } });
    await d.family.update({ where: { id }, data: { deletedAt: now } });
    await audit(c.sub, "family.delete", id);
    return { ok: true };
  });

  // ---------------- Invites ----------------

  app.post("/api/families/:id/invites", async (req) => {
    const c = member(req);
    const { id } = req.params as { id: string };
    const body = z.object({ role: z.enum(["caregiver", "member"]).default("member"), claimFor: z.string().uuid().nullable().optional() }).parse(req.body ?? {});
    const d = db();
    const me = await myRow(d, id, c.sub);
    if (!isCarer(me.role)) throw new HttpError(403, "not_allowed");
    if (body.role === "caregiver" && me.role !== "owner") throw new HttpError(403, "owner_only");
    const held = await activeRestriction(d, c.sub, "invites");
    if (held) throw new HttpError(429, "restricted", `${held.reason} You can appeal in Me, Account.`);
    if (body.claimFor) {
      const dep = await targetRow(d, id, body.claimFor);
      if (dep.role !== "dependant") throw new HttpError(400, "not_a_dependant");
    } else {
      const count = await d.familyMember.count({ where: { familyId: id, leftAt: null } });
      if (count >= MAX_PEOPLE) throw new HttpError(409, "family_full", "A family can have up to 6 people.");
    }
    const token = randomToken(24);
    // A claim link keeps the dependant's row id in usedBy until it is accepted.
    const inv = await d.familyInvite.create({ data: { familyId: id, tokenHash: sha256(token), role: body.claimFor ? "claim" : body.role, createdBy: c.sub, expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000), usedBy: body.claimFor ?? null } });
    const base = process.env.PUBLIC_BASE_URL ?? "http://localhost:8080";
    return { invite: { id: inv.id, role: body.claimFor ? "claim" : body.role, expiresAt: inv.expiresAt, link: `${base}/join#${token}`, token } };
  });

  app.get("/api/invites/:token", async (req) => {
    const { token } = req.params as { token: string };
    const d = db();
    const inv = await d.familyInvite.findUnique({ where: { tokenHash: sha256(token) } });
    if (!inv || inv.usedAt || inv.expiresAt.getTime() < Date.now()) throw new HttpError(404, "invite_not_found", "This invite has expired or was already used.");
    const fam = await d.family.findFirst({ where: { id: inv.familyId, deletedAt: null } });
    if (!fam) throw new HttpError(404, "invite_not_found");
    const claim = inv.role === "claim" && inv.usedBy ? await d.familyMember.findFirst({ where: { id: inv.usedBy } }) : null;
    return { family: { name: fam.name }, role: inv.role === "claim" ? "member" : inv.role, claimName: claim?.displayName ?? null, expiresAt: inv.expiresAt };
  });

  app.post("/api/invites/:token/accept", async (req) => {
    const c = member(req);
    const { token } = req.params as { token: string };
    const body = z.object({ displayName: z.string().trim().min(1).max(80), personId: z.string().uuid().nullable().optional() }).parse(req.body);
    const d = db();
    const inv = await d.familyInvite.findUnique({ where: { tokenHash: sha256(token) } });
    if (!inv || inv.usedAt || inv.expiresAt.getTime() < Date.now()) throw new HttpError(404, "invite_not_found", "This invite has expired or was already used.");
    const fam = await d.family.findFirst({ where: { id: inv.familyId, deletedAt: null } });
    if (!fam) throw new HttpError(404, "invite_not_found");
    if (await d.familyMember.findFirst({ where: { familyId: fam.id, memberId: c.sub, leftAt: null } })) throw new HttpError(409, "already_in_family");
    if ((await myFamilies(d, c.sub)).length >= MAX_FAMILIES_PER_ACCOUNT) throw new HttpError(409, "too_many_families", "You can be in up to 2 families.");
    if (body.personId && !(await d.person.findFirst({ where: { id: body.personId, householdId: c.hh, deletedAt: null } }))) throw new HttpError(404, "person_not_found");
    let row: FamilyMemberRow;
    if (inv.role === "claim" && inv.usedBy) {
      // A dependant takes over their own profile: the person and their records move to the
      // new account's household, and the row becomes a member who chooses what to share.
      const dep = (await d.familyMember.findFirst({ where: { id: inv.usedBy, familyId: fam.id, leftAt: null, role: "dependant" } })) as FamilyMemberRow | null;
      if (!dep || !dep.personId) throw new HttpError(404, "invite_not_found");
      await requireConsent(d, c.hh);
      const from = dep.householdId;
      await d.person.update({ where: { id: dep.personId }, data: { householdId: c.hh } });
      const packs = await d.pack.findMany({ where: { householdId: from, personId: dep.personId }, select: { id: true } });
      await d.pack.updateMany({ where: { householdId: from, personId: dep.personId }, data: { householdId: c.hh } });
      if (packs.length) await d.doseLog.updateMany({ where: { packId: { in: packs.map((p) => p.id) } }, data: { householdId: c.hh } });
      await d.diaryEntry.updateMany({ where: { householdId: from, personId: dep.personId }, data: { householdId: c.hh } });
      await d.reading.updateMany({ where: { householdId: from, personId: dep.personId }, data: { householdId: c.hh } });
      row = (await d.familyMember.update({ where: { id: dep.id }, data: { role: "member", memberId: c.sub, householdId: c.hh, displayName: body.displayName, share: js({}) } })) as FamilyMemberRow;
    } else {
      const count = await d.familyMember.count({ where: { familyId: fam.id, leftAt: null } });
      if (count >= MAX_PEOPLE) throw new HttpError(409, "family_full", "A family can have up to 6 people.");
      row = (await d.familyMember.create({ data: { familyId: fam.id, role: inv.role, memberId: c.sub, householdId: c.hh, personId: body.personId ?? null, displayName: body.displayName } })) as FamilyMemberRow;
    }
    await d.familyInvite.update({ where: { id: inv.id }, data: { usedAt: new Date(), usedBy: c.sub } });
    await audit(c.sub, "family.join", fam.id);
    return { family: await familyOut(fam.id, row) };
  });

  // ---------------- People ----------------

  app.post("/api/families/:id/dependants", async (req) => {
    const c = member(req);
    const { id } = req.params as { id: string };
    const body = z.object({ displayName: z.string().trim().min(1).max(80), personId: z.string().uuid().nullable().optional() }).parse(req.body);
    const d = db();
    const me = await myRow(d, id, c.sub);
    if (!isCarer(me.role)) throw new HttpError(403, "not_allowed");
    const count = await d.familyMember.count({ where: { familyId: id, leftAt: null } });
    if (count >= MAX_PEOPLE) throw new HttpError(409, "family_full", "A family can have up to 6 people.");
    await requireConsent(d, c.hh);
    // The dependant is a person in the caller's household: an existing one, or a new one.
    let personId = body.personId ?? null;
    if (personId) {
      if (!(await d.person.findFirst({ where: { id: personId, householdId: c.hh, deletedAt: null } }))) throw new HttpError(404, "person_not_found");
    } else {
      personId = (await d.person.create({ data: { householdId: c.hh, displayName: body.displayName, healthEnc: await encryptHealth({}) } })).id;
    }
    await d.familyMember.create({ data: { familyId: id, role: "dependant", memberId: null, householdId: c.hh, personId, displayName: body.displayName, share: js(Object.fromEntries(SHARE_ITEMS.map((k) => [k, true]))) } });
    return { family: await familyOut(id, me) };
  });

  app.patch("/api/families/:id/people/:fmId", async (req) => {
    const c = member(req);
    const { id, fmId } = req.params as { id: string; fmId: string };
    const body = z
      .object({
        role: z.enum(["caregiver", "member"]).optional(),
        displayName: z.string().trim().min(1).max(80).optional(),
        share: ShareIn.optional(),
        personId: z.string().uuid().nullable().optional(),
        missedWindowMin: Window.optional(),
        secondWindowMin: Window.optional(),
        missedConsent: z.boolean().optional(),
      })
      .parse(req.body);
    const d = db();
    const me = await myRow(d, id, c.sub);
    const t = await targetRow(d, id, fmId);
    const self = t.id === me.id;
    const forDependant = t.role === "dependant" && isCarer(me.role);
    if (body.role !== undefined) {
      if (me.role !== "owner" || t.role === "owner" || t.role === "dependant") throw new HttpError(403, "owner_only");
    }
    // Sharing and the missed dose chain consent belong to the person (or the carers for a dependant).
    if ((body.share !== undefined || body.missedConsent !== undefined || body.personId !== undefined) && !self && !forDependant) throw new HttpError(403, "only_the_person");
    if ((body.missedWindowMin !== undefined || body.secondWindowMin !== undefined) && !self && !forDependant) throw new HttpError(403, "only_the_person");
    if (body.displayName !== undefined && !self && !forDependant && me.role !== "owner") throw new HttpError(403, "not_allowed");
    if (body.personId && !(await d.person.findFirst({ where: { id: body.personId, householdId: t.householdId, deletedAt: null } }))) throw new HttpError(404, "person_not_found");
    const share = body.share ? { ...shareOf(t), ...body.share } : undefined;
    if (t.role === "dependant" && share) for (const k of SHARE_ITEMS) share[k] = true;
    const updated = (await d.familyMember.update({
      where: { id: t.id },
      data: {
        ...(body.role ? { role: body.role } : {}),
        ...(body.displayName ? { displayName: body.displayName } : {}),
        ...(share ? { share: js(share as Share) } : {}),
        ...(body.personId !== undefined ? { personId: body.personId } : {}),
        ...(body.missedWindowMin !== undefined ? { missedWindowMin: body.missedWindowMin } : {}),
        ...(body.secondWindowMin !== undefined ? { secondWindowMin: body.secondWindowMin } : {}),
        ...(body.missedConsent !== undefined ? { missedConsentAt: body.missedConsent ? new Date() : null } : {}),
      },
    })) as FamilyMemberRow;
    await audit(c.sub, "family.person.update", `${id}:${t.id}`);
    return { person: rowOut(updated, self ? updated : me) };
  });

  /** Leave (yourself) or remove someone (owner, or a carer removing a dependant). Access ends at once. */
  app.post("/api/families/:id/people/:fmId/leave", async (req) => {
    const c = member(req);
    const { id, fmId } = req.params as { id: string; fmId: string };
    const d = db();
    const me = await myRow(d, id, c.sub);
    const t = await targetRow(d, id, fmId);
    const self = t.id === me.id;
    if (!self && me.role !== "owner" && !(t.role === "dependant" && isCarer(me.role))) throw new HttpError(403, "not_allowed");
    const now = new Date();
    if (t.role === "owner") {
      const rows = (await d.familyMember.findMany({ where: { familyId: id, leftAt: null }, orderBy: { joinedAt: "asc" } })) as FamilyMemberRow[];
      const next = rows.find((r) => r.role === "caregiver" && r.memberId) ?? rows.find((r) => r.role === "member" && r.memberId);
      if (!next) {
        await d.familyMember.updateMany({ where: { familyId: id, leftAt: null }, data: { leftAt: now } });
        await d.family.update({ where: { id }, data: { deletedAt: now } });
        return { ok: true, familyDeleted: true };
      }
      await d.familyMember.update({ where: { id: next.id }, data: { role: "owner" } });
      await d.family.update({ where: { id }, data: { ownerMemberId: next.memberId! } });
    }
    await d.familyMember.update({ where: { id: t.id }, data: { leftAt: now, missedConsentAt: null } });
    await audit(c.sub, self ? "family.leave" : "family.remove", `${id}:${t.id}`);
    return { ok: true, familyDeleted: false };
  });

  // ---------------- What a carer sees ----------------

  async function view(req: FastifyRequest, item: (typeof SHARE_ITEMS)[number]) {
    const c = member(req);
    const { id, fmId } = req.params as { id: string; fmId: string };
    const d = db();
    const me = await myRow(d, id, c.sub);
    const t = await targetRow(d, id, fmId);
    requireCan(me, t, item);
    if (!t.personId) throw new HttpError(404, "no_profile_yet", "This person has not picked their profile yet.");
    return { d, me, t, personId: t.personId };
  }

  app.get("/api/families/:id/people/:fmId/health", async (req) => {
    const { d, t, personId } = await view(req, "health");
    const p = await d.person.findFirst({ where: { id: personId, householdId: t.householdId, deletedAt: null } });
    if (!p) throw new HttpError(404, "person_not_found");
    return { person: await toPersonOut(p) };
  });

  // A carer's view of the health timeline: only with "health" shared, and lab results only one by one.
  app.get("/api/families/:id/people/:fmId/timeline", async (req) => {
    const { d, t, personId } = await view(req, "health");
    const p = await d.person.findFirst({ where: { id: personId, householdId: t.householdId, deletedAt: null } });
    if (!p) throw new HttpError(404, "person_not_found");
    const out = await toPersonOut(p);
    const items = await buildTimeline(d, t.householdId, personId, t.role !== "dependant");
    return { person: out, conditions: out.health.conditions ?? [], allergies: out.health.allergies ?? [], items };
  });

  app.patch("/api/families/:id/people/:fmId/health", async (req) => {
    const { d, me, t, personId } = await view(req, "health");
    if (t.role !== "dependant" && t.id !== me.id) throw new HttpError(403, "only_the_person");
    const body = z.object({ health: z.record(z.string(), z.unknown()) }).parse(req.body);
    const p = await d.person.findFirst({ where: { id: personId, householdId: t.householdId, deletedAt: null } });
    if (!p) throw new HttpError(404, "person_not_found");
    const current = (await toPersonOut(p)).health;
    const updated = await d.person.update({ where: { id: personId }, data: { healthEnc: await encryptHealth({ ...current, ...(body.health as HealthProfile) }) } });
    const { recheckPerson } = await import("../services/clash.js");
    await recheckPerson(d, t.householdId, personId).catch(() => undefined);
    return { person: await toPersonOut(updated) };
  });

  app.get("/api/families/:id/people/:fmId/alerts", async (req) => {
    const { d, t, personId } = await view(req, "alerts");
    const packs = await d.pack.findMany({ where: { householdId: t.householdId, personId, deletedAt: null }, select: { id: true, name: true } });
    const matches = packs.length ? await d.alertMatch.findMany({ where: { packId: { in: packs.map((p) => p.id) } }, include: { alert: { select: { id: true, title: true, sourceUrl: true, publishedAt: true, alertType: true } } } }) : [];
    return { alerts: matches.map((m) => ({ ...m.alert, packId: m.packId, packName: packs.find((p) => p.id === m.packId)?.name ?? null, matchedOn: m.matchedOn, at: m.createdAt })) };
  });

  app.get("/api/families/:id/people/:fmId/diary", async (req) => {
    const { d, t, personId } = await view(req, "diary");
    const rows = await d.diaryEntry.findMany({ where: { householdId: t.householdId, personId, deletedAt: null }, orderBy: { at: "desc" }, take: 100 });
    return { entries: await Promise.all(rows.map(async (r) => ({ id: r.id, packId: r.packId, at: r.at, text: await decryptField(r.textEnc), source: r.source, redFlags: pj<string[]>(r.redFlags, []) }))) };
  });

  app.get("/api/families/:id/people/:fmId/readings", async (req) => {
    const { d, t, personId } = await view(req, "readings");
    const rows = await d.reading.findMany({ where: { householdId: t.householdId, personId, deletedAt: null }, orderBy: { at: "desc" }, take: 200 });
    return { readings: await Promise.all(rows.map(async (r) => ({ id: r.id, kind: r.kind, at: r.at, values: await decryptJson<Record<string, number>>(r.valuesEnc), flag: r.flag }))) };
  });

  /** Emergency card: allergies, conditions, current medicines and the emergency contact. */
  app.get("/api/families/:id/people/:fmId/emergency", async (req) => {
    const { d, t, personId } = await view(req, "health");
    const p = await d.person.findFirst({ where: { id: personId, householdId: t.householdId, deletedAt: null } });
    if (!p) throw new HttpError(404, "person_not_found");
    const h = (await toPersonOut(p)).health;
    const packs = await d.pack.findMany({ where: { householdId: t.householdId, personId, deletedAt: null, status: "active" }, orderBy: { addedAt: "asc" } });
    return {
      card: {
        name: t.displayName,
        ageBand: h.ageBand ?? null,
        allergies: h.allergies ?? [],
        conditions: h.conditions ?? [],
        g6pd: h.g6pd ?? null,
        genotype: h.genotype ?? null,
        medicines: packs.map((k) => ({ name: k.name, strength: k.strength, since: k.addedAt })),
        emergencyContact: h.emergencyContact ?? null,
      },
    };
  });
}
