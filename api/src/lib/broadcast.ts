import type { Db } from "./db.js";
import { pj } from "./json.js";
import { notifyHousehold, type Channel } from "./notify.js";

export type SegmentFilter = { state?: string; appVersion?: string; lang?: "en" | "pcm" };

export async function segmentHouseholds(d: Db, seg: SegmentFilter): Promise<string[]> {
  const members = await d.member.findMany({
    where: { deletedAt: null, suspendedAt: null, isReviewer: false, ...(seg.state ? { state: seg.state } : {}), ...(seg.appVersion ? { appVersion: seg.appVersion } : {}), ...(seg.lang ? { lang: seg.lang } : {}) },
    select: { householdId: true },
  });
  return [...new Set(members.map((m) => m.householdId))];
}

/** Sends a broadcast to every household in its segment. Used directly for small sends and by the agent after approval. */
export async function sendBroadcast(d: Db, id: string): Promise<number> {
  const b = await d.broadcast.findUniqueOrThrow({ where: { id } });
  if (b.status !== "approved") return 0;
  await d.broadcast.update({ where: { id }, data: { status: "sending" } });
  const households = await segmentHouseholds(d, pj<SegmentFilter>(b.segment, {}));
  let sent = 0;
  for (const hh of households) {
    const r = await notifyHousehold(d, {
      householdId: hh,
      type: "broadcast",
      priority: b.priority as "normal" | "critical",
      title: { en: b.titleEn, pcm: b.titlePcm },
      body: { en: b.bodyEn, pcm: b.bodyPcm },
      dedupeKey: `broadcast:${b.id}`,
      channels: pj<Channel[]>(b.channels, ["inapp"]),
    });
    if (r.notificationId) sent++;
  }
  await d.broadcast.update({ where: { id }, data: { status: "sent", sentCount: sent, sentAt: new Date() } });
  return sent;
}

