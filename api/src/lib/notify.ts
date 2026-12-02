import { decryptField } from "./crypto.js";
import type { Db } from "./db.js";
import { pj } from "./json.js";
import { emailHtml, mail } from "./mailer.js";
import { getControls } from "./appControls.js";

// One NotificationService for push, SMS, email and the in-app inbox.
// Routing: CRITICAL goes to every channel the user has, at once, and ignores quiet hours.
// NORMAL goes to push and in-app only, and waits outside quiet hours (21:00 to 07:00 WAT).
// Dose reminders, check-ins and expiry reminders stay local on the phone.

export type Priority = "critical" | "normal";
export type Channel = "push" | "sms" | "email" | "inapp";
export type Message = {
  householdId: string;
  type: string;
  priority: Priority;
  title: { en: string; pcm: string };
  body: { en: string; pcm: string };
  deepLink?: string;
  /** Same household and key are sent once (per alert, per pack...). */
  dedupeKey: string;
  /** Broadcasts choose their channels explicitly. Otherwise routing follows the priority. */
  channels?: Channel[];
};

/**
 * Push text can show on a lock screen, so it never names a medicine or a person. The inbox in the
 * app keeps the full text. Types not listed here already use generic text.
 */
export function lockScreenText(type: string, lang: "en" | "pcm"): { title: string; body: string } | null {
  const pcm = lang === "pcm";
  switch (type) {
    case "alert_match":
      return { title: "NAFDAC alert", body: pcm ? "One pack for your cabinet dey NAFDAC alert. Open Kabinet make you see which one." : "A pack in your cabinet is named in a NAFDAC alert. Open Kabinet to see which one." };
    case "alert_match_family":
      return { title: "NAFDAC alert", body: pcm ? "One pack for your family cabinet dey NAFDAC alert. Open Kabinet make you see." : "A pack in your family's cabinet is named in a NAFDAC alert. Open Kabinet to see." };
    case "alert_retracted":
      return { title: "Kabinet update", body: pcm ? "One alert no concern your pack again. Open Kabinet make you see." : "An alert no longer applies to one of your packs. Open Kabinet to see." };
    default:
      return null;
  }
}

export interface PushSender {
  enabled(): Promise<boolean>;
  send(installationIds: string[], m: { title: string; body: string; deepLink?: string; priority: Priority }): Promise<{ id: string }>;
}
export interface SmsSender {
  enabled(): Promise<boolean>;
  send(to: string, text: string): Promise<{ id: string }>;
}

const disabled = { enabled: async () => false, send: async () => ({ id: "" }) };
let pushSender: PushSender = disabled;
let smsSender: SmsSender = disabled;
export function setPushSender(p: PushSender) {
  pushSender = p;
}
export function setSmsSender(s: SmsSender) {
  smsSender = s;
}

const WAT_OFFSET_H = 1;
export function inQuietHours(now = new Date()): boolean {
  const h = (now.getUTCHours() + WAT_OFFSET_H) % 24;
  return h >= 21 || h < 7;
}

/** Earliest send time for a normal message: now, or 07:00 WAT if inside quiet hours. */
export function nextAllowed(now = new Date()): Date {
  if (!inQuietHours(now)) return now;
  const wat = new Date(now.getTime() + WAT_OFFSET_H * 3600_000);
  const d = new Date(Date.UTC(wat.getUTCFullYear(), wat.getUTCMonth(), wat.getUTCDate(), 7 - WAT_OFFSET_H, 0, 0));
  if (wat.getUTCHours() >= 21) d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

type Prefs = { push: boolean; sms: boolean; email: boolean };
const MAX_PER_DAY: Record<Priority, number> = { critical: 20, normal: 3 };

/** Sends a message to every member of a household. Returns the channels used per member. */
export async function notifyHousehold(d: Db, m: Message, now = new Date()): Promise<{ notificationId: string | null; sends: { channel: Channel; status: string }[] }> {
  // Dedupe per household and key.
  const dup = await d.notification.findFirst({ where: { householdId: m.householdId, dedupeKey: m.dedupeKey } });
  if (dup) return { notificationId: dup.id, sends: [] };
  // Rate limit per household. The operator's test push (type "test", function key only) neither
  // counts nor is limited, so emulator runs can never use up a household's room for real alerts.
  const today = await d.notification.count({ where: { householdId: m.householdId, priority: m.priority, type: { not: "test" }, createdAt: { gt: new Date(now.getTime() - 86_400_000) } } });
  if (m.type !== "test" && today >= MAX_PER_DAY[m.priority]) return { notificationId: null, sends: [{ channel: "inapp", status: "rate_limited" }] };

  const n = await d.notification.create({
    data: { householdId: m.householdId, type: m.type, priority: m.priority, titleEn: m.title.en, titlePcm: m.title.pcm, bodyEn: m.body.en, bodyPcm: m.body.pcm, deepLink: m.deepLink ?? null, dedupeKey: m.dedupeKey },
  });
  const sends: { channel: Channel; status: string }[] = [];
  const log = async (channel: Channel, status: string, providerId?: string, error?: string) => {
    sends.push({ channel, status });
    await d.notificationSend.create({ data: { notificationId: n.id, channel, status, providerId: providerId ?? null, error: error?.slice(0, 1000) ?? null } });
  };
  await log("inapp", "delivered");

  const members = await d.member.findMany({ where: { householdId: m.householdId, deletedAt: null } });
  const quiet = m.priority === "normal" && inQuietHours(now);
  const controls = await getControls(d).catch(() => null);
  const featureOn = (f: "notify_push" | "notify_sms" | "notify_email") => controls?.features[f].on !== false;
  const want = (c: Channel) => !m.channels || m.channels.includes(c);
  let outsideDelivered = false;

  for (const mem of members) {
    const prefs = pj<Prefs>(mem.notifyPrefs, { push: true, sms: true, email: true });
    const lang = mem.lang === "pcm" ? "pcm" : "en";
    const title = m.title[lang];
    const body = m.body[lang];

    // Push (both priorities)
    if (!want("push") || !featureOn("notify_push")) {
      if (want("push")) await log("push", "switched_off");
    } else if (prefs.push && !quiet) {
      const devices = await d.pushDevice.findMany({ where: { memberId: mem.id, disabledAt: null }, orderBy: { createdAt: "desc" } });
      if (devices.length && (await pushSender.enabled())) {
        try {
          const lock = lockScreenText(m.type, lang);
          const r = await pushSender.send(devices.map((x) => x.installationId), { title: lock?.title ?? title, body: lock?.body ?? body, deepLink: m.deepLink, priority: m.priority });
          await log("push", "sent", r.id);
          outsideDelivered = true;
        } catch (e) {
          await log("push", "failed", undefined, String(e));
        }
      } else await log("push", devices.length ? "disabled" : "no_device");
    } else if (quiet && prefs.push) await log("push", "deferred_quiet_hours", `member:${mem.id}`);

    if (m.priority !== "critical" && !m.channels) continue;

    // SMS
    if (want("sms") && featureOn("notify_sms") && prefs.sms && mem.phoneEnc) {
      if (await smsSender.enabled()) {
        try {
          const r = await smsSender.send(await decryptField(mem.phoneEnc), `Kabinet: ${title}. ${body}`.slice(0, 300));
          await log("sms", "sent", r.id);
          outsideDelivered = true;
        } catch (e) {
          await log("sms", "failed", undefined, String(e));
        }
      } else await log("sms", "disabled");
    }

    // Email (critical). Also the fallback when push and SMS could not deliver.
    const emailAllowed = want("email") && featureOn("notify_email") && (prefs.email || (m.priority === "critical" && !outsideDelivered));
    if (emailAllowed && mem.channel === "email" && !mem.isReviewer) {
      try {
        const to = await decryptField(mem.identityEnc);
        const r = await mail().send({
          to,
          subject: `Kabinet: ${title}`,
          text: `${title}\n\n${body}\n\nOpen the Kabinet app to see what to do.\n\nKabinet checks NAFDAC registration, alerts and the pack label. It doesn't diagnose and doesn't replace your pharmacist or doctor.`,
          html: emailHtml({ heading: title, intro: body, paragraphs: ["Open the Kabinet app to see what to do."], footer: "Kabinet checks NAFDAC registration, alerts and the pack label. It doesn't diagnose and doesn't replace your pharmacist or doctor." }),
        });
        await log("email", "sent", r.id);
        outsideDelivered = true;
      } catch (e) {
        await log("email", "failed", undefined, String(e));
      }
    }
  }
  return { notificationId: n.id, sends };
}

/** Sends one push that quiet hours held back. Returns true if it was sent now. */
export async function sendDeferredPush(d: Db, sendId: string): Promise<boolean> {
  const row = await d.notificationSend.findUnique({ where: { id: sendId } });
  if (!row || row.status !== "deferred_quiet_hours" || !row.providerId?.startsWith("member:")) return false;
  const n = await d.notification.findUnique({ where: { id: row.notificationId } });
  const mem = await d.member.findUnique({ where: { id: row.providerId.slice(7) } });
  if (!n || !mem || mem.deletedAt) {
    await d.notificationSend.update({ where: { id: sendId }, data: { status: "dropped" } });
    return false;
  }
  const lang = mem.lang === "pcm" ? "pcm" : "en";
  const devices = await d.pushDevice.findMany({ where: { memberId: mem.id, disabledAt: null }, orderBy: { createdAt: "desc" } });
  if (!devices.length || !(await pushSender.enabled())) {
    await d.notificationSend.update({ where: { id: sendId }, data: { status: devices.length ? "disabled" : "no_device" } });
    return false;
  }
  try {
    const lock = lockScreenText(n.type, lang);
    const r = await pushSender.send(devices.map((x) => x.installationId), { title: lock?.title ?? (lang === "pcm" ? n.titlePcm : n.titleEn), body: lock?.body ?? (lang === "pcm" ? n.bodyPcm : n.bodyEn), deepLink: n.deepLink ?? undefined, priority: "normal" });
    await d.notificationSend.update({ where: { id: sendId }, data: { status: "sent", providerId: r.id } });
    return true;
  } catch (e) {
    await d.notificationSend.update({ where: { id: sendId }, data: { status: "failed", error: String(e).slice(0, 1000) } });
    return false;
  }
}
