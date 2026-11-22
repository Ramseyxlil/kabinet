import type { Db } from "./db.js";
import { pj } from "./json.js";
import { notifyHousehold, type Channel } from "./notify.js";

export type SegmentFilter = { state?: string; appVersion?: string; lang?: "en" | "pcm"; family?: "in_family" | "no_family"; entitlement?: "covered" | "paying" };

export async function segmentHouseholds(d: Db, seg: SegmentFilter): Promise<string[]> {
  const members = await d.member.findMany({
    where: { deletedAt: null, suspendedAt: null, isReviewer: false, ...(seg.state ? { state: seg.state } : {}), ...(seg.appVersion ? { appVersion: seg.appVersion } : {}), ...(seg.lang ? { lang: seg.lang } : {}) },
    select: { id: true, householdId: true },
  });
  let list = members;
  if (seg.family || seg.entitlement) {
    const rows = await d.familyMember.findMany({ where: { leftAt: null, memberId: { in: members.map((m) => m.id) } } });
    const live = new Set((await d.family.findMany({ where: { deletedAt: null } })).map((f) => f.id));
    const famOf = new Map<string, string[]>();
    for (const r of rows) if (r.memberId && live.has(r.familyId)) famOf.set(r.memberId, [...(famOf.get(r.memberId) ?? []), r.familyId]);
    if (seg.family === "in_family") list = list.filter((m) => famOf.has(m.id));
    if (seg.family === "no_family") list = list.filter((m) => !famOf.has(m.id));
    if (seg.entitlement) {
      const now = new Date();
      const ents = await d.entitlement.findMany({ where: { entitlement: "family_care", revokedAt: null } });
      const ok = new Set(ents.filter((e) => (!e.endAt || e.endAt > now) && (seg.entitlement === "covered" || e.source === "play_subscription")).map((e) => e.familyId));
      list = list.filter((m) => (famOf.get(m.id) ?? []).some((f) => ok.has(f)));
    }
  }
  return [...new Set(list.map((m) => m.householdId))];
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

