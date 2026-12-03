import type { Db } from "../lib/db.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { encryptField, hmac } from "../lib/crypto.js";
import { db } from "../lib/db.js";
import { js, pj } from "../lib/json.js";
import { normalizeIdentity } from "../lib/otp.js";
import { hubs } from "../lib/senders.js";
import { HttpError, member, requireMember } from "../auth.js";

type InstallationApi = { upsertInstallation(id: string, token: string, tags: string[]): Promise<void>; deleteInstallation(id: string): Promise<void> };
let installations: () => InstallationApi = hubs;
export function setInstallations(f: () => InstallationApi): void {
  installations = f;
}

/** How many push devices the review account keeps (the newest); the rest leave the hub. */
export const REVIEW_DEVICES_KEPT = 5;

export async function pruneReviewDevices(d: Db, hub: InstallationApi, memberId: string, keep = REVIEW_DEVICES_KEPT): Promise<number> {
  const devices = await d.pushDevice.findMany({ where: { memberId, disabledAt: null }, orderBy: { lastSeenAt: "desc" }, select: { id: true, installationId: true } });
  const old = devices.slice(keep);
  for (const dev of old) {
    if (dev.installationId) await hub.deleteInstallation(dev.installationId).catch(() => undefined);
    await d.pushDevice.update({ where: { id: dev.id }, data: { disabledAt: new Date() } });
  }
  return old.length;
}

export async function notificationRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireMember);

  /** In-app inbox, newest first. */
  app.get("/api/inbox", async (req) => {
    const c = member(req);
    const { since } = z.object({ since: z.string().datetime().optional() }).parse(req.query);
    const rows = await db().notification.findMany({ where: { householdId: c.hh, ...(since ? { createdAt: { gt: new Date(since) } } : {}) }, orderBy: { createdAt: "desc" }, take: 100 });
    return {
      items: rows.map((n) => ({ id: n.id, type: n.type, priority: n.priority, title: { en: n.titleEn, pcm: n.titlePcm }, body: { en: n.bodyEn, pcm: n.bodyPcm }, deepLink: n.deepLink, createdAt: n.createdAt, read: !!n.readAt })),
      unread: rows.filter((n) => !n.readAt).length,
      serverTime: new Date().toISOString(),
    };
  });

  app.post("/api/inbox/read", async (req) => {
    const { ids } = z.object({ ids: z.array(z.string().uuid()).max(200) }).parse(req.body);
    await db().notification.updateMany({ where: { id: { in: ids }, householdId: member(req).hh }, data: { readAt: new Date() } });
    return { ok: true };
  });

  /** Registers this phone for push after sign-in. The FCM token is sent to Notification Hubs, and only its hash is stored. */
  app.post("/api/devices", async (req) => {
    const c = member(req);
    const b = z.object({ token: z.string().min(20).max(4096), installationId: z.string().regex(/^[A-Za-z0-9-]{8,100}$/), platform: z.literal("android").default("android"), appVersion: z.string().max(20).optional() }).parse(req.body);
    const d = db();
    const tokenHash = await hmac("refresh-pepper", `push:${b.token}`);
    await installations().upsertInstallation(b.installationId, b.token, [`household:${c.hh}`, `member:${c.sub}`]);
    const existing = await d.pushDevice.findFirst({ where: { OR: [{ tokenHash }, { installationId: b.installationId }] } });
    if (existing) await d.pushDevice.update({ where: { id: existing.id }, data: { memberId: c.sub, householdId: c.hh, tokenHash, installationId: b.installationId, appVersion: b.appVersion ?? null, lastSeenAt: new Date(), disabledAt: null } });
    else await d.pushDevice.create({ data: { memberId: c.sub, householdId: c.hh, platform: b.platform, tokenHash, installationId: b.installationId, appVersion: b.appVersion ?? null } });
    if (b.appVersion) await d.member.update({ where: { id: c.sub }, data: { appVersion: b.appVersion } });
    // The review account signs in on a fresh emulator every test run: it keeps only its newest
    // phones, so test devices never use up the push hub's device limit (500 on the Free tier).
    const m = await d.member.findUnique({ where: { id: c.sub }, select: { isReviewer: true } });
    if (m?.isReviewer) await pruneReviewDevices(d, installations(), c.sub);
    return { ok: true };
  });

  app.delete("/api/devices/:installationId", async (req) => {
    const { installationId } = req.params as { installationId: string };
    const d = db();
    const dev = await d.pushDevice.findFirst({ where: { installationId, memberId: member(req).sub } });
    if (!dev) throw new HttpError(404, "device_not_found");
    await installations().deleteInstallation(installationId).catch(() => undefined);
    await d.pushDevice.update({ where: { id: dev.id }, data: { disabledAt: new Date() } });
    return { ok: true };
  });

  app.get("/api/me/notifications", async (req) => {
    const m = await db().member.findUnique({ where: { id: member(req).sub } });
    return { prefs: pj(m?.notifyPrefs, { push: true, sms: true, email: true }), hasPhone: !!m?.phoneEnc, emailChannel: m?.channel === "email" };
  });

  app.put("/api/me/notifications", async (req) => {
    const b = z.object({ push: z.boolean(), sms: z.boolean(), email: z.boolean(), phone: z.string().max(20).nullable().optional() }).parse(req.body);
    const data: { notifyPrefs: string; phoneEnc?: string | null } = { notifyPrefs: js({ push: b.push, sms: b.sms, email: b.email }) };
    if (b.phone !== undefined) {
      if (b.phone === null || b.phone === "") data.phoneEnc = null;
      else {
        const p = normalizeIdentity("sms", b.phone);
        if (!p) throw new HttpError(400, "invalid_phone", "That phone number does not look right.");
        data.phoneEnc = await encryptField(p);
      }
    }
    await db().member.update({ where: { id: member(req).sub }, data });
    return { ok: true, prefs: { push: b.push, sms: b.sms, email: b.email }, note: "Critical NAFDAC alerts always reach you by at least one channel." };
  });
}
