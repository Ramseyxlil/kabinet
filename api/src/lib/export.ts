import { decryptField, decryptJson } from "./crypto.js";
import type { Db } from "./db.js";
import { pj } from "./json.js";
import { toPersonOut } from "../services/persons.js";

/** Everything stored for a household, decrypted, as one JSON object. */
export async function exportHousehold(d: Db, householdId: string) {
  const members = await d.member.findMany({ where: { householdId, deletedAt: null } });
  const persons = await d.person.findMany({ where: { householdId, deletedAt: null } });
  const packs = await d.pack.findMany({ where: { householdId, deletedAt: null } });
  const schedules = await d.schedule.findMany({ where: { packId: { in: packs.map((p) => p.id) } } });
  const events = await d.event.findMany({ where: { householdId }, orderBy: { createdAt: "desc" }, take: 5000 });
  const consents = await d.consent.findMany({ where: { householdId } });
  const snaps = await d.snap.findMany({ where: { householdId }, orderBy: { createdAt: "desc" }, take: 1000 });
  const docs = await d.document.findMany({ where: { householdId, deletedAt: null } });
  const inbox = await d.notification.findMany({ where: { householdId }, orderBy: { createdAt: "desc" }, take: 500 });
  return {
    exportedAt: new Date().toISOString(),
    householdId,
    members: await Promise.all(members.map(async (m) => ({ id: m.id, identity: await decryptField(m.identityEnc), channel: m.channel, role: m.role, lang: m.lang, notifyPrefs: pj(m.notifyPrefs, {}), createdAt: m.createdAt }))),
    persons: await Promise.all(persons.map(toPersonOut)),
    packs: packs.map((p) => ({ ...p, ingredients: pj(p.ingredients, []), verdictReasons: pj(p.verdictReasons, []), photoPaths: undefined })),
    schedules: schedules.map((s) => ({ ...s, times: pj(s.times, []) })),
    consents,
    checks: snaps.map((s) => ({ id: s.id, createdAt: s.createdAt, fields: pj(s.confirmed ?? s.extracted, null), verdict: s.verdict })),
    documents: await Promise.all(docs.map(async (x) => ({ id: x.id, createdAt: x.createdAt, items: x.extractedEnc ? await decryptJson(x.extractedEnc) : null }))),
    notifications: inbox.map((n) => ({ type: n.type, title: n.titleEn, body: n.bodyEn, at: n.createdAt })),
    events: events.map((e) => ({ type: e.type, props: pj(e.props, {}), at: e.createdAt })),
  };
}
