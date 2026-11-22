import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { requestApproval } from "../lib/approvals.js";
import { DEFAULT_CONTROLS, FEATURES, getControls, maskIdentity, saveControls, type AppControls } from "../lib/appControls.js";
import { decryptField, hmac } from "../lib/crypto.js";
import { db, type Db } from "../lib/db.js";
import { js, pj } from "../lib/json.js";
import { notifyHousehold } from "../lib/notify.js";
import { segmentHouseholds, sendBroadcast } from "../lib/broadcast.js";
import { normalizeIdentity } from "../lib/otp.js";
import { HttpError, requireAdmin } from "../auth.js";
import { softDeleteHousehold } from "./account.js";
import { requireRecentSignIn } from "./controls.js";
import { toPersonOut } from "../services/persons.js";

export const BROADCAST_APPROVAL_THRESHOLD = 1000;

const who = (req: FastifyRequest) => req.admin!.email ?? req.admin!.oid;
async function audit(d: Db, req: FastifyRequest, action: string, target: string | null, reason: string) {
  await d.auditLog.create({ data: { actor: who(req), action, target, reason: reason.slice(0, 1000) } });
}

const Lang = z.object({ en: z.string().min(1).max(500), pcm: z.string().min(1).max(500) });
const ControlsIn = z.object({
  maintenance: z.object({ on: z.boolean(), message: Lang, until: z.string().datetime().nullable() }),
  features: z.record(z.enum(FEATURES), z.object({ on: z.boolean(), message: Lang })),
  minVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  latestVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  banner: z.object({ level: z.enum(["info", "warning", "critical"]), text: Lang, link: z.string().url().nullable(), expiresAt: z.string().datetime().nullable() }).nullable(),
  reason: z.string().min(3).max(500),
});

export const Segment = z.object({ state: z.string().max(40).optional(), appVersion: z.string().max(20).optional(), lang: z.enum(["en", "pcm"]).optional(), family: z.enum(["in_family", "no_family"]).optional(), entitlement: z.enum(["covered", "paying"]).optional() }).default({});
const BroadcastIn = z.object({
  segment: Segment,
  channels: z.array(z.enum(["inapp", "push", "email", "sms"])).min(1),
  priority: z.enum(["normal", "critical"]).default("normal"),
  title: Lang,
  body: Lang,
});

export async function operatorRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAdmin);

  // ---- App control panel ----
  app.get("/api/admin/controls", async () => ({ controls: await getControls(db(), 0), features: FEATURES }));

  app.put("/api/admin/controls", { preHandler: requireRecentSignIn }, async (req) => {
    const b = ControlsIn.parse(req.body);
    const { reason, ...rest } = b;
    const next: AppControls = { ...DEFAULT_CONTROLS, ...rest, features: { ...DEFAULT_CONTROLS.features, ...rest.features } };
    const before = await getControls(db(), 0);
    await saveControls(db(), next);
    const changes = [
      before.maintenance.on !== next.maintenance.on ? `maintenance ${next.maintenance.on ? "on" : "off"}` : null,
      ...FEATURES.filter((f) => before.features[f].on !== next.features[f].on).map((f) => `${f} ${next.features[f].on ? "on" : "off"}`),
      before.minVersion !== next.minVersion ? `minVersion ${next.minVersion}` : null,
      before.latestVersion !== next.latestVersion ? `latestVersion ${next.latestVersion}` : null,
      JSON.stringify(before.banner) !== JSON.stringify(next.banner) ? `banner ${next.banner ? next.banner.level : "removed"}` : null,
    ].filter(Boolean);
    await audit(db(), req, "controls_update", changes.join(", ") || "no change", reason);
    return { ok: true, controls: next };
  });

  // ---- Users ----
  app.get("/api/admin/users", async (req) => {
    const q = z.object({ q: z.string().max(200).optional(), from: z.string().optional(), to: z.string().optional() }).parse(req.query);
    const d = db();
    let where: Record<string, unknown> = { deletedAt: null };
    const term = q.q?.trim();
    if (term) {
      if (/^[0-9a-f-]{36}$/i.test(term)) where = { householdId: term };
      else {
        const channel = term.includes("@") ? "email" : "sms";
        const id = normalizeIdentity(channel, term);
        if (!id) throw new HttpError(400, "invalid_search", "Enter a full email, phone number or household id.");
        where = { identityHash: await hmac("otp-pepper", `${channel}:${id}`) };
      }
    }
    if (q.from || q.to) where.createdAt = { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) };
    const rows = await d.member.findMany({ where, orderBy: { createdAt: "desc" }, take: 100 });
    return {
      users: await Promise.all(
        rows.map(async (m) => ({ id: m.id, householdId: m.householdId, identity: maskIdentity(await decryptField(m.identityEnc).catch(() => "?")), channel: m.channel, createdAt: m.createdAt, lastSeenAt: m.lastSeenAt, suspended: !!m.suspendedAt, appVersion: m.appVersion })),
      ),
    };
  });

  app.get("/api/admin/users/:id", async (req) => {
    const { id } = req.params as { id: string };
    const d = db();
    const m = await d.member.findUnique({ where: { id } });
    if (!m) throw new HttpError(404, "user_not_found");
    const [members, persons, packs, snaps, devices, consent] = await Promise.all([
      d.member.count({ where: { householdId: m.householdId, deletedAt: null } }),
      d.person.count({ where: { householdId: m.householdId, deletedAt: null } }),
      d.pack.count({ where: { householdId: m.householdId, deletedAt: null } }),
      d.snap.count({ where: { householdId: m.householdId } }),
      d.pushDevice.count({ where: { memberId: m.id, disabledAt: null } }),
      d.consent.findFirst({ where: { householdId: m.householdId, withdrawnAt: null }, orderBy: { grantedAt: "desc" } }),
    ]);
    const prefs = pj<{ push: boolean; sms: boolean; email: boolean }>(m.notifyPrefs, { push: true, sms: true, email: true });
    const notices = await d.notification.findMany({ where: { householdId: m.householdId }, orderBy: { createdAt: "desc" }, take: 20 });
    return {
      user: {
        id: m.id,
        householdId: m.householdId,
        identity: maskIdentity(await decryptField(m.identityEnc).catch(() => "?")),
        channel: m.channel,
        role: m.role,
        lang: m.lang,
        createdAt: m.createdAt,
        lastActive: m.lastSeenAt,
        suspended: m.suspendedAt ? { at: m.suspendedAt, reason: m.suspendReason } : null,
        appVersion: m.appVersion,
        householdSize: { members, persons },
        packs,
        snaps,
        channelsOn: { push: prefs.push && devices > 0, sms: prefs.sms && !!m.phoneEnc, email: prefs.email && m.channel === "email", devices },
        consentVersion: consent?.version ?? null,
      },
      messages: notices.map((n) => ({ id: n.id, type: n.type, priority: n.priority, title: n.titleEn, createdAt: n.createdAt })),
    };
  });

  const Reason = z.object({ reason: z.string().min(5).max(500) });
  const Confirmed = Reason.extend({ confirm: z.string() });

  /** Health details stay hidden unless revealed with a typed reason; every reveal is logged and listed in the weekly digest. */
  app.post("/api/admin/users/:id/reveal-health", { preHandler: requireRecentSignIn }, async (req) => {
    const { id } = req.params as { id: string };
    const { reason } = Reason.parse(req.body);
    const d = db();
    const m = await d.member.findUnique({ where: { id } });
    if (!m) throw new HttpError(404, "user_not_found");
    const persons = await d.person.findMany({ where: { householdId: m.householdId, deletedAt: null } });
    await audit(d, req, "health_reveal", `household:${m.householdId}`, reason);
    return { persons: await Promise.all(persons.map(toPersonOut)) };
  });

  app.post("/api/admin/users/:id/suspend", { preHandler: requireRecentSignIn }, async (req) => {
    const { id } = req.params as { id: string };
    const { reason, confirm } = Confirmed.parse(req.body);
    if (confirm !== "SUSPEND") throw new HttpError(400, "confirm_required", 'Type SUSPEND to confirm.');
    const d = db();
    await d.member.update({ where: { id }, data: { suspendedAt: new Date(), suspendReason: reason, sessionVersion: { increment: 1 } } });
    await d.refreshToken.updateMany({ where: { memberId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    await audit(d, req, "user_suspend", id, reason);
    return { ok: true };
  });

  app.post("/api/admin/users/:id/unsuspend", { preHandler: requireRecentSignIn }, async (req) => {
    const { id } = req.params as { id: string };
    const { reason } = Reason.parse(req.body);
    await db().member.update({ where: { id }, data: { suspendedAt: null, suspendReason: null } });
    await audit(db(), req, "user_unsuspend", id, reason);
    return { ok: true };
  });

  app.post("/api/admin/users/:id/sign-out-everywhere", { preHandler: requireRecentSignIn }, async (req) => {
    const { id } = req.params as { id: string };
    const { reason, confirm } = Confirmed.parse(req.body);
    if (confirm !== "SIGN OUT") throw new HttpError(400, "confirm_required", "Type SIGN OUT to confirm.");
    const d = db();
    await d.member.update({ where: { id }, data: { sessionVersion: { increment: 1 } } });
    await d.refreshToken.updateMany({ where: { memberId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    await audit(d, req, "user_sign_out_all", id, reason);
    return { ok: true };
  });

  app.post("/api/admin/users/:id/reset-snap-limit", { preHandler: requireRecentSignIn }, async (req) => {
    const { id } = req.params as { id: string };
    const { reason } = Reason.parse(req.body);
    await db().member.update({ where: { id }, data: { snapCapResetAt: new Date() } });
    await audit(db(), req, "user_reset_snap_limit", id, reason);
    return { ok: true };
  });

  app.post("/api/admin/users/:id/resend", { preHandler: requireRecentSignIn }, async (req) => {
    const { id } = req.params as { id: string };
    const b = Reason.extend({ notificationId: z.string().uuid() }).parse(req.body);
    const d = db();
    const m = await d.member.findUnique({ where: { id } });
    const n = await d.notification.findFirst({ where: { id: b.notificationId, householdId: m?.householdId } });
    if (!m || !n) throw new HttpError(404, "message_not_found");
    const r = await notifyHousehold(d, {
      householdId: m.householdId,
      type: n.type,
      priority: n.priority as "normal" | "critical",
      title: { en: n.titleEn, pcm: n.titlePcm },
      body: { en: n.bodyEn, pcm: n.bodyPcm },
      deepLink: n.deepLink ?? undefined,
      dedupeKey: `${n.dedupeKey}:resend:${Date.now()}`,
    });
    await audit(d, req, "user_resend_message", `${id}:${n.id}`, b.reason);
    return { ok: true, sends: r.sends };
  });

  app.post("/api/admin/users/:id/export", { preHandler: requireRecentSignIn }, async (req) => {
    const { id } = req.params as { id: string };
    const { reason } = Reason.parse(req.body);
    const d = db();
    const m = await d.member.findUnique({ where: { id } });
    if (!m) throw new HttpError(404, "user_not_found");
    const r = await d.exportRequest.create({ data: { householdId: m.householdId, memberId: m.id } });
    await audit(d, req, "user_export", id, reason);
    return { ok: true, requestId: r.id, note: "The privacy agent builds the export and emails the user a 72-hour link." };
  });

  app.post("/api/admin/users/:id/delete", { preHandler: requireRecentSignIn }, async (req) => {
    const { id } = req.params as { id: string };
    const { reason, confirm } = Confirmed.parse(req.body);
    if (confirm !== "DELETE") throw new HttpError(400, "confirm_required", "Type DELETE to confirm.");
    const d = db();
    const m = await d.member.findUnique({ where: { id } });
    if (!m) throw new HttpError(404, "user_not_found");
    await d.deletionRequest.create({ data: { householdId: m.householdId, identityHash: m.identityHash, source: "admin", softDeletedAt: new Date() } });
    await softDeleteHousehold(d, m.householdId);
    await audit(d, req, "user_delete", id, reason);
    return { ok: true, note: "Hidden now. The privacy agent erases it within 24 hours and emails the user." };
  });

  // ---- Broadcasts ----
  app.post("/api/admin/broadcasts/preview", async (req) => {
    const b = BroadcastIn.parse(req.body);
    const households = await segmentHouseholds(db(), b.segment);
    return { audience: households.length, needsApproval: households.length > BROADCAST_APPROVAL_THRESHOLD, preview: { title: b.title, body: b.body, channels: b.channels, priority: b.priority } };
  });

  app.post("/api/admin/broadcasts", { preHandler: requireRecentSignIn }, async (req) => {
    const b = BroadcastIn.extend({ reason: z.string().min(3).max(500) }).parse(req.body);
    const d = db();
    const audience = (await segmentHouseholds(d, b.segment)).length;
    const big = audience > BROADCAST_APPROVAL_THRESHOLD;
    const bc = await d.broadcast.create({
      data: { createdBy: who(req), segment: js(b.segment), channels: js(b.channels), priority: b.priority, titleEn: b.title.en, titlePcm: b.title.pcm, bodyEn: b.body.en, bodyPcm: b.body.pcm, audience, status: big ? "awaiting_approval" : "approved" },
    });
    await audit(d, req, "broadcast_create", bc.id, `${b.reason} (audience ${audience})`);
    if (big) {
      await requestApproval(d, {
        kind: "broadcast",
        title: `Send a broadcast to ${audience} households?`,
        summary: `A broadcast was prepared in admin by ${who(req)}. Sends to more than ${BROADCAST_APPROVAL_THRESHOLD} households need this approval.`,
        evidence: [
          { label: "Audience", value: String(audience) },
          { label: "Channels", value: b.channels.join(", ") },
          { label: "Title (English)", value: b.title.en },
          { label: "Message (English)", value: b.body.en },
          { label: "Message (Pidgin)", value: b.body.pcm },
          { label: "Segment", value: JSON.stringify(b.segment) },
        ],
        onApprove: "Send the broadcast now.",
        onReject: "Cancel the broadcast. Nothing is sent.",
        safeDefault: "reject",
        refType: "broadcast",
        refId: bc.id,
        dedupeKey: `broadcast:${bc.id}`,
        editPath: "/admin/#broadcasts",
      });
      return { ok: true, id: bc.id, audience, status: "awaiting_approval" };
    }
    const sent = await sendBroadcast(d, bc.id);
    return { ok: true, id: bc.id, audience, status: "sent", sent };
  });

  app.get("/api/admin/broadcasts", async () => ({ broadcasts: await db().broadcast.findMany({ orderBy: { createdAt: "desc" }, take: 100 }) }));
}
