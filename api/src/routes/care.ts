// v1.1.0 health extras: side effect diary, BP and sugar, fasting, doctor visit card, clinic view,
// refill, course and sweep insights, weekly digest and voice commands. Every rule result comes
// from rules.v2.json through rules/extras.ts, and only once that rule is signed off.
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { db, type Db } from "../lib/db.js";
import { js, pj } from "../lib/json.js";
import { decryptField, decryptJson, encryptField, encryptJson, randomToken, sha256 } from "../lib/crypto.js";
import { HttpError, member, requireMember } from "../auth.js";
import { requireConsent, toPersonOut } from "../services/persons.js";
import { requireFeature } from "../services/family.js";
import { approvedRule, approvedRules } from "../services/ruleGate.js";
import { getControls, flagOn, type Feature } from "../lib/appControls.js";
import { speechToText } from "../lib/speech.js";
import { matchIntent } from "../lib/voiceIntents.js";
import {
  courseDay, courseDaysFromLeaflet, diaryRedFlags, disposalText, fastingTimes, isAntibiotic, isAntimalarial, malariaNudge,
  monthlySweep, readingFlag, readingFlagText, redFlagText, refillEstimate, validReading, weeklyDigest,
} from "../rules/extras.js";
import { EMERGENCY_CARD, isEmergency } from "../services/emergency.js";

const DAY = 86_400_000;

async function personIn(d: Db, hh: string, personId: string) {
  const p = await d.person.findFirst({ where: { id: personId, householdId: hh, deletedAt: null } });
  if (!p) throw new HttpError(404, "person_not_found");
  return p;
}

async function featureOn(req: FastifyRequest, d: Db, f: Feature): Promise<boolean> {
  const c = await getControls(d);
  return flagOn(f, c.features[f], { memberId: req.member?.sub ?? null, deviceId: req.deviceId ?? null, appVersion: String(req.headers["x-app-version"] ?? "") || null });
}

async function leafletFor(d: Db, productId: number | null): Promise<string | null> {
  if (!productId) return null;
  const l = await d.leafletText.findUnique({ where: { productId } }).catch(() => null);
  return l?.status === "ok" ? l.text : null;
}

export async function careRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireMember);
  // Carers may log a diary note or a reading for someone who shares it, with X-Act-For.
  app.addHook("preHandler", async (req) => {
    if (req.headers["x-act-for"] === undefined) return;
    const url = req.url.split("?")[0]!;
    const ok = /^\/api\/persons\/[^/]+\/(diary|readings)$/.test(url);
    if (!ok) throw new HttpError(403, "not_allowed_for_others");
    // Re-use the pack permission check with the right item: diary or readings must be shared.
    const item = url.endsWith("diary") ? "diary" : "readings";
    const d = db();
    const fm = await d.familyMember.findFirst({ where: { id: String(req.headers["x-act-for"]), leftAt: null } });
    if (!fm) throw new HttpError(404, "person_not_found");
    const viewer = await d.familyMember.findFirst({ where: { familyId: fm.familyId, memberId: member(req).sub, leftAt: null } });
    const { requireCan } = await import("../services/family.js");
    if (!viewer) throw new HttpError(404, "person_not_found");
    requireCan(viewer as never, fm as never, item);
    if (req.method !== "GET") requireCan(viewer as never, fm as never, "act");
    if ((req.params as { id: string }).id !== fm.personId) throw new HttpError(404, "person_not_found");
    req.actFor = { fmId: fm.id, familyId: fm.familyId, personId: fm.personId!, ownHousehold: member(req).hh, byName: viewer.displayName };
    req.member = { ...member(req), hh: fm.householdId };
  });

  // ---------------- Side effect diary ----------------

  const DiaryIn = z.object({ text: z.string().trim().min(1).max(2000), packId: z.string().uuid().nullable().optional(), source: z.enum(["text", "voice"]).default("text"), at: z.string().datetime({ offset: true }).optional() });

  app.post("/api/persons/:id/diary", async (req) => {
    const c = member(req);
    const { id } = req.params as { id: string };
    const d = db();
    await requireFeature(req, d, "side_effect_diary");
    await requireConsent(d, c.hh);
    await personIn(d, c.hh, id);
    const body = DiaryIn.parse(req.body);
    if (body.packId && !(await d.pack.findFirst({ where: { id: body.packId, householdId: c.hh, personId: id, deletedAt: null } }))) throw new HttpError(404, "pack_not_found");
    // Red flags from the reviewed word list only, and only once signed off.
    const approved = await approvedRules(d);
    const flags = diaryRedFlags(body.text).filter((r) => approved.has(r));
    const e = await d.diaryEntry.create({ data: { householdId: c.hh, personId: id, packId: body.packId ?? null, at: body.at ? new Date(body.at) : new Date(), textEnc: await encryptField(body.text), source: body.source, redFlags: js(flags), byMemberId: c.sub } });
    // Emergency words always bring up the fixed card (safety principle 8), whatever the side-effect rules' state.
    const emergency = isEmergency(body.text);
    return { entry: { id: e.id, packId: e.packId, at: e.at, text: body.text, source: e.source, redFlags: flags }, redFlag: flags.length || emergency ? { text: emergency ? EMERGENCY_CARD : redFlagText() } : null };
  });

  app.get("/api/persons/:id/diary", async (req) => {
    const c = member(req);
    const { id } = req.params as { id: string };
    const d = db();
    await personIn(d, c.hh, id);
    const q = z.object({ packId: z.string().uuid().optional() }).parse(req.query);
    const rows = await d.diaryEntry.findMany({ where: { householdId: c.hh, personId: id, deletedAt: null, ...(q.packId ? { packId: q.packId } : {}) }, orderBy: { at: "desc" }, take: 200 });
    return { entries: await Promise.all(rows.map(async (r) => ({ id: r.id, packId: r.packId, at: r.at, text: await decryptField(r.textEnc), source: r.source, redFlags: pj<string[]>(r.redFlags, []) }))) };
  });

  app.delete("/api/diary/:entryId", async (req) => {
    const c = member(req);
    const { entryId } = req.params as { entryId: string };
    const r = await db().diaryEntry.updateMany({ where: { id: entryId, householdId: c.hh, deletedAt: null }, data: { deletedAt: new Date(), textEnc: await encryptField("") } });
    if (!r.count) throw new HttpError(404, "entry_not_found");
    return { ok: true };
  });

  /** Voice note to text with Azure Speech. The audio is not stored. */
  app.post("/api/voice/transcribe", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const d = db();
    const c = member(req);
    const file = await req.file();
    if (!file) throw new HttpError(400, "audio_required");
    const audio = await file.toBuffer();
    if (audio.length > 2_000_000) throw new HttpError(413, "audio_too_long");
    const lang = (await d.member.findUnique({ where: { id: c.sub }, select: { lang: true } }))?.lang === "pcm" ? "pcm" : "en";
    const text = await speechToText().transcribe(audio, file.mimetype || "audio/wav", lang);
    return { text, intent: (await featureOn(req, d, "voice_first")) ? matchIntent(text) : null };
  });

  // ---------------- BP and sugar ----------------

  const ReadingIn = z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("bp"), systolic: z.number().int(), diastolic: z.number().int(), pulse: z.number().int().min(20).max(250).optional(), at: z.string().datetime({ offset: true }) }),
    z.object({ kind: z.literal("sugar"), mmol: z.number().optional(), mgdl: z.number().optional(), at: z.string().datetime({ offset: true }), timing: z.enum(["fasting", "after_meal", "random"]).optional() }),
  ]);

  app.post("/api/persons/:id/readings", async (req) => {
    const c = member(req);
    const { id } = req.params as { id: string };
    const d = db();
    await requireFeature(req, d, "bp_sugar_log");
    await requireConsent(d, c.hh);
    await personIn(d, c.hh, id);
    const body = ReadingIn.parse(req.body);
    const at = new Date(body.at);
    if (at.getTime() > Date.now() + 10 * 60_000 || at.getTime() < Date.now() - 365 * DAY) throw new HttpError(422, "invalid_time");
    let values: Record<string, number>;
    let flag: string | null;
    if (body.kind === "bp") {
      const r = { kind: "bp" as const, systolic: body.systolic, diastolic: body.diastolic };
      if (!validReading(r)) throw new HttpError(422, "invalid_reading", "Check the numbers: the top number should be bigger than the bottom one.");
      values = { systolic: body.systolic, diastolic: body.diastolic, ...(body.pulse ? { pulse: body.pulse } : {}) };
      flag = readingFlag(r);
      if (flag && !(await approvedRule(d, "READING_BP"))) flag = null;
    } else {
      const mmol = body.mmol ?? (body.mgdl !== undefined ? Math.round((body.mgdl / 18) * 10) / 10 : NaN);
      const r = { kind: "sugar" as const, mmol };
      if (!validReading(r)) throw new HttpError(422, "invalid_reading", "Check the number and the unit.");
      values = { mmol, ...(body.mgdl !== undefined ? { mgdl: body.mgdl } : {}) };
      flag = readingFlag(r);
      if (flag && !(await approvedRule(d, "READING_SUGAR"))) flag = null;
    }
    const row = await d.reading.create({ data: { householdId: c.hh, personId: id, kind: body.kind, valuesEnc: await encryptJson({ ...values, ...(body.kind === "sugar" && body.timing ? { timing: body.timing } : {}) }), at, flag, byMemberId: c.sub } });
    return { reading: { id: row.id, kind: row.kind, at: row.at, values, flag }, alert: flag ? { text: readingFlagText() } : null };
  });

  app.get("/api/persons/:id/readings", async (req) => {
    const c = member(req);
    const { id } = req.params as { id: string };
    const d = db();
    await personIn(d, c.hh, id);
    const rows = await d.reading.findMany({ where: { householdId: c.hh, personId: id, deletedAt: null }, orderBy: { at: "desc" }, take: 500 });
    return { readings: await Promise.all(rows.map(async (r) => ({ id: r.id, kind: r.kind, at: r.at, values: await decryptJson<Record<string, number>>(r.valuesEnc), flag: r.flag }))) };
  });

  app.delete("/api/readings/:readingId", async (req) => {
    const c = member(req);
    const { readingId } = req.params as { readingId: string };
    const r = await db().reading.updateMany({ where: { id: readingId, householdId: c.hh, deletedAt: null }, data: { deletedAt: new Date() } });
    if (!r.count) throw new HttpError(404, "reading_not_found");
    return { ok: true };
  });

  // ---------------- Fasting ----------------

  const FastIn = z.object({ startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), windowStart: z.string().regex(/^\d{2}:\d{2}$/), windowEnd: z.string().regex(/^\d{2}:\d{2}$/) });

  async function fastingPreview(d: Db, hh: string, personId: string, window: { start: string; end: string }) {
    const packs = await d.pack.findMany({ where: { householdId: hh, personId, deletedAt: null, status: "active" } });
    const schedules = await d.schedule.findMany({ where: { packId: { in: packs.map((p) => p.id) } } });
    const approved = await approvedRule(d, "FASTING_FLEXIBLE");
    const out = [];
    for (const p of packs) {
      const s = schedules.find((x) => x.packId === p.id);
      if (!s) continue;
      const before = pj<string[]>(s.times, []);
      const r = fastingTimes(before, window, approved ? await leafletFor(d, p.productId) : null);
      out.push({ packId: p.id, name: p.name, before, after: r.times, action: r.action, quote: r.quote, note: r.text ?? null });
    }
    return out;
  }

  app.post("/api/persons/:id/fasting/preview", async (req) => {
    const c = member(req);
    const { id } = req.params as { id: string };
    const d = db();
    await requireFeature(req, d, "fasting_mode");
    await personIn(d, c.hh, id);
    const body = FastIn.parse(req.body);
    return { items: await fastingPreview(d, c.hh, id, { start: body.windowStart, end: body.windowEnd }) };
  });

  app.post("/api/persons/:id/fasting", async (req) => {
    const c = member(req);
    const { id } = req.params as { id: string };
    const d = db();
    await requireFeature(req, d, "fasting_mode");
    await personIn(d, c.hh, id);
    const body = FastIn.parse(req.body);
    const start = new Date(`${body.startDate}T00:00:00+01:00`);
    const end = new Date(`${body.endDate}T23:59:59+01:00`);
    if (end.getTime() <= start.getTime() || end.getTime() - start.getTime() > 60 * DAY) throw new HttpError(422, "invalid_dates");
    if (await d.fastingPlan.findFirst({ where: { householdId: c.hh, personId: id, revertedAt: null } })) throw new HttpError(409, "fasting_already_on");
    const items = await fastingPreview(d, c.hh, id, { start: body.windowStart, end: body.windowEnd });
    const prior: Record<string, string[]> = {};
    for (const it of items.filter((i) => i.action === "move")) {
      prior[it.packId] = it.before;
      await d.schedule.updateMany({ where: { packId: it.packId }, data: { times: js(it.after) } });
    }
    const plan = await d.fastingPlan.create({ data: { householdId: c.hh, personId: id, startDate: start, endDate: end, windowStart: body.windowStart, windowEnd: body.windowEnd, prior: js(prior), appliedAt: new Date() } });
    return { plan: { id: plan.id, startDate: body.startDate, endDate: body.endDate, windowStart: body.windowStart, windowEnd: body.windowEnd }, items };
  });

  app.get("/api/persons/:id/fasting", async (req) => {
    const c = member(req);
    const { id } = req.params as { id: string };
    const d = db();
    await revertEndedFasting(d, new Date());
    const plan = await d.fastingPlan.findFirst({ where: { householdId: c.hh, personId: id, revertedAt: null } });
    return { plan: plan ? { id: plan.id, startDate: plan.startDate, endDate: plan.endDate, windowStart: plan.windowStart, windowEnd: plan.windowEnd, moved: Object.keys(pj(plan.prior, {})).length } : null };
  });

  app.delete("/api/persons/:id/fasting", async (req) => {
    const c = member(req);
    const { id } = req.params as { id: string };
    const d = db();
    const plan = await d.fastingPlan.findFirst({ where: { householdId: c.hh, personId: id, revertedAt: null } });
    if (!plan) throw new HttpError(404, "fasting_not_on");
    await revertPlan(d, plan);
    return { ok: true };
  });

  // ---------------- Doctor visit card and clinic view ----------------

  app.get("/api/persons/:id/doctor-card", async (req) => {
    const c = member(req);
    const { id } = req.params as { id: string };
    const d = db();
    await requireFeature(req, d, "doctor_card");
    return { card: await doctorCard(d, c.hh, id) };
  });

  app.post("/api/persons/:id/clinic-share", async (req) => {
    const c = member(req);
    const { id } = req.params as { id: string };
    const d = db();
    await requireFeature(req, d, "clinic_qr");
    await personIn(d, c.hh, id);
    const token = randomToken(24);
    const share = await d.clinicShare.create({ data: { householdId: c.hh, personId: id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + DAY) } });
    const base = process.env.PUBLIC_BASE_URL ?? "http://localhost:8080";
    return { share: { id: share.id, expiresAt: share.expiresAt, url: `${base}/clinic#${token}` } };
  });

  app.get("/api/persons/:id/clinic-share", async (req) => {
    const c = member(req);
    const { id } = req.params as { id: string };
    const rows = await db().clinicShare.findMany({ where: { householdId: c.hh, personId: id, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" } });
    return { shares: rows.map((s) => ({ id: s.id, expiresAt: s.expiresAt, viewCount: s.viewCount, createdAt: s.createdAt })) };
  });

  app.delete("/api/clinic-share/:shareId", async (req) => {
    const c = member(req);
    const { shareId } = req.params as { shareId: string };
    const r = await db().clinicShare.updateMany({ where: { id: shareId, householdId: c.hh, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!r.count) throw new HttpError(404, "share_not_found");
    return { ok: true };
  });

  // ---------------- Insights: refill, course, malaria, clashes, sweep ----------------

  app.get("/api/insights", async (req) => {
    const c = member(req);
    const d = db();
    const now = new Date();
    const on = async (f: Feature) => featureOn(req, d, f);
    const [refillOn, courseOn, malariaOn, sweepOn, clashOn] = [await on("refill"), await on("antibiotic_course"), await on("malaria_nudge"), await on("monthly_sweep"), await on("clash_watch")];
    const approved = await approvedRules(d);
    const packs = await d.pack.findMany({ where: { householdId: c.hh, deletedAt: null } });
    const active = packs.filter((p) => p.status === "active");
    const schedules = await d.schedule.findMany({ where: { packId: { in: active.map((p) => p.id) } } });
    const doses = await d.doseLog.findMany({ where: { householdId: c.hh, action: "taken" } });
    const recalled = new Set((await d.alertMatch.findMany({ where: { householdId: c.hh } })).map((m) => m.packId));
    const perPack = [];
    for (const p of active) {
      const times = pj<string[]>(schedules.find((s) => s.packId === p.id)?.times, []);
      const mine = doses.filter((x) => x.packId === p.id);
      const ings = pj<string[]>(p.ingredients, []);
      const pack = { name: p.name, ingredients: ings };
      const refill = refillOn && times.length ? refillEstimate({ packSize: p.packSize, unitsPerDose: p.unitsPerDose, dosesPerDay: times.length, trackByDate: p.trackByDate, startedAt: p.addedAt, takenCount: mine.length }, now) : null;
      // Ask once whether to track by date when nothing has been marked for a week.
      const askTrackByDate = refillOn && !!p.packSize && !p.trackByDate && times.length > 0 && mine.length === 0 && now.getTime() - p.addedAt.getTime() > 7 * DAY;
      let course = null;
      if (courseOn && approved.has("COURSE_ANTIBIOTIC") && isAntibiotic(pack)) {
        const days = p.courseDays ?? courseDaysFromLeaflet(await leafletFor(d, p.productId))?.days ?? null;
        if (days) course = courseDay(p.courseStartedAt ?? p.addedAt, days, now);
      }
      const malaria = malariaOn && approved.has("MALARIA_TEST_NUDGE") && isAntimalarial(pack) && now.getTime() - p.addedAt.getTime() < 3 * DAY ? malariaNudge() : null;
      perPack.push({ packId: p.id, personId: p.personId, refill, askTrackByDate, course, malaria, clashes: clashOn ? pj<unknown[]>(p.clashes, []) : [] });
    }
    const sweep = sweepOn
      ? {
          ...monthlySweep(packs.filter((p) => !p.deletedAt).map((p) => ({ id: p.id, name: p.name, status: p.status, expiryDate: p.expiryDate, lastTakenAt: doses.filter((x) => x.packId === p.id).reduce<Date | null>((a, x) => (!a || x.at > a ? x.at : a), null), recalled: recalled.has(p.id) })), now),
          disposal: approved.has("DISPOSAL_GUIDANCE") ? disposalText() : null,
        }
      : null;
    return { packs: perPack, sweep };
  });

  /** "Share refill list": product, strength and pack size. No dose advice. */
  app.get("/api/refill-list", async (req) => {
    const c = member(req);
    const d = db();
    await requireFeature(req, d, "refill");
    const q = z.object({ packIds: z.string().optional() }).parse(req.query);
    const ids = q.packIds?.split(",").filter(Boolean);
    const packs = await d.pack.findMany({ where: { householdId: c.hh, deletedAt: null, status: "active", ...(ids?.length ? { id: { in: ids } } : {}) } });
    const lines = packs.map((p) => [p.name, p.strength, p.packSize ? `pack of ${p.packSize}` : null].filter(Boolean).join(", "));
    return { items: packs.map((p) => ({ name: p.name, strength: p.strength, packSize: p.packSize })), text: `Refill list\n${lines.map((l) => `- ${l}`).join("\n")}` };
  });

  /** The weekly summary read aloud: numbers from code in a fixed template, Azure Speech voice. */
  app.get("/api/digest/audio", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const c = member(req);
    const d = db();
    await requireFeature(req, d, "weekly_voice_digest");
    const q = z.object({ personId: z.string().uuid(), lang: z.enum(["en", "pcm"]).default("en") }).parse(req.query);
    const people = await familyDigestFor(d, c.hh, c.sub, new Date());
    const p = people.find((x) => x.personId === q.personId);
    if (!p) throw new HttpError(404, "person_not_found");
    const { speech } = await import("../lib/speech.js");
    const { audio } = await speech().synthesize(p.text[q.lang], q.lang);
    reply.header("Cache-Control", "private, max-age=3600").type("audio/mpeg");
    return reply.send(audio);
  });

  /** Weekly digest numbers per person, for the voice note and the inbox copy. */
  app.get("/api/digest", async (req) => {
    const c = member(req);
    const d = db();
    await requireFeature(req, d, "weekly_voice_digest");
    return { people: await familyDigestFor(d, c.hh, c.sub, new Date()) };
  });
}

// ---------------- Shared helpers (also used by the clinic page and the agents) ----------------

type Plan = { id: string; householdId: string; personId: string; prior: string };

async function revertPlan(d: Db, plan: Plan): Promise<void> {
  const prior = pj<Record<string, string[]>>(plan.prior, {});
  for (const [packId, times] of Object.entries(prior)) await d.schedule.updateMany({ where: { packId }, data: { times: js(times) } });
  await d.fastingPlan.update({ where: { id: plan.id }, data: { revertedAt: new Date() } });
}

/** Turns the times back for every plan whose end date has passed. */
export async function revertEndedFasting(d: Db, now: Date): Promise<number> {
  const ended = await d.fastingPlan.findMany({ where: { revertedAt: null, endDate: { lt: now } } });
  for (const p of ended) await revertPlan(d, p);
  return ended.length;
}

export async function doctorCard(d: Db, hh: string, personId: string, now = new Date()) {
  const p = await d.person.findFirst({ where: { id: personId, householdId: hh, deletedAt: null } });
  if (!p) throw new HttpError(404, "person_not_found");
  const person = await toPersonOut(p);
  const packs = await d.pack.findMany({ where: { householdId: hh, personId, deletedAt: null, status: "active" }, orderBy: { addedAt: "asc" } });
  const since = new Date(now.getTime() - 30 * DAY);
  const doses = packs.length ? await d.doseLog.findMany({ where: { packId: { in: packs.map((k) => k.id) }, scheduledFor: { gte: since } } }) : [];
  const diary = await d.diaryEntry.findMany({ where: { householdId: hh, personId, deletedAt: null, at: { gte: since } }, orderBy: { at: "desc" }, take: 30 });
  const readings = await d.reading.findMany({ where: { householdId: hh, personId, deletedAt: null, at: { gte: since } }, orderBy: { at: "desc" }, take: 60 });
  return {
    header: { en: "Made by the user from their own records in Kabinet. This is not a medical record.", pcm: "Na the person make am from wetin dem save for Kabinet. E no be medical record." },
    name: person.displayName,
    ageBand: person.health.ageBand ?? null,
    allergies: person.health.allergies ?? [],
    conditions: person.health.conditions ?? [],
    medicines: packs.map((k) => ({ name: k.name, strength: k.strength, startedAt: k.addedAt, taken30d: doses.filter((x) => x.packId === k.id && x.action === "taken").length, missed30d: doses.filter((x) => x.packId === k.id && x.action === "missed").length })),
    diary: await Promise.all(diary.map(async (e) => ({ at: e.at, text: await decryptField(e.textEnc) }))),
    readings: await Promise.all(readings.map(async (r) => ({ kind: r.kind, at: r.at, values: await decryptJson<Record<string, number>>(r.valuesEnc) }))),
    generatedAt: now,
  };
}

/** Own household, plus (for Family Care) everyone in the caller's families who shares doses with them. */
export async function familyDigestFor(d: Db, hh: string, memberId: string, now: Date) {
  const own = await digestFor(d, hh, now);
  const { myFamilies, can } = await import("../services/family.js");
  const extra: Awaited<ReturnType<typeof digestFor>> = [];
  for (const me of await myFamilies(d, memberId)) {
    const rows = await d.familyMember.findMany({ where: { familyId: me.familyId, leftAt: null } });
    for (const t of rows) {
      if (!t.personId || t.householdId === hh || !can(me, t as never, "doses")) continue;
      if (extra.some((x) => x.personId === t.personId)) continue;
      extra.push(...(await digestFor(d, t.householdId, now, t.personId)).map((x) => ({ ...x, name: t.displayName, text: weeklyDigest({ person: t.displayName, taken: x.taken, missed: x.missed, refillsDue: x.refillsDue, alerts: x.alerts }) })));
    }
  }
  return [...own, ...extra];
}

export async function digestFor(d: Db, hh: string, now: Date, onlyPersonId?: string) {
  const persons = await d.person.findMany({ where: { householdId: hh, deletedAt: null, ...(onlyPersonId ? { id: onlyPersonId } : {}) } });
  const since = new Date(now.getTime() - 7 * DAY);
  const out = [];
  for (const p of persons) {
    const packs = await d.pack.findMany({ where: { householdId: hh, personId: p.id, deletedAt: null, status: "active" } });
    if (!packs.length) continue;
    const ids = packs.map((k) => k.id);
    const logs = await d.doseLog.findMany({ where: { packId: { in: ids }, scheduledFor: { gte: since, lte: now } } });
    const schedules = await d.schedule.findMany({ where: { packId: { in: ids } } });
    const taken = logs.filter((l) => l.action === "taken").length;
    // Expected doses: times per day for each pack, for the days it was in the cabinet this week.
    const expected = packs.reduce((n, k) => {
      const days = Math.min(7, Math.max(0, Math.ceil((now.getTime() - Math.max(k.addedAt.getTime(), since.getTime())) / DAY)));
      return n + pj<string[]>(schedules.find((s) => s.packId === k.id)?.times, []).length * days;
    }, 0);
    const missed = Math.max(0, expected - taken);
    const refillsDue = packs.filter((k) => {
      const times = pj<string[]>(schedules.find((s) => s.packId === k.id)?.times, []).length;
      const r = times ? refillEstimate({ packSize: k.packSize, unitsPerDose: k.unitsPerDose, dosesPerDay: times, trackByDate: k.trackByDate, startedAt: k.addedAt, takenCount: logs.filter((l) => l.packId === k.id && l.action === "taken").length }, now) : null;
      return r?.remind;
    }).length;
    const expiring = packs.filter((k) => k.expiryDate && k.expiryDate.getTime() - now.getTime() < 30 * DAY && k.expiryDate.getTime() > now.getTime()).length;
    const alerts = await d.alertMatch.count({ where: { householdId: hh, packId: { in: ids }, createdAt: { gte: since } } });
    out.push({ personId: p.id, name: p.displayName, taken, expected, missed, refillsDue, expiring, alerts, text: weeklyDigest({ person: p.displayName, taken, missed, refillsDue, alerts }) });
  }
  return out;
}

/** The clinic page data for a share token, or null when expired or revoked. Counts the view. */
export async function clinicCard(d: Db, token: string) {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) return null;
  const s = await d.clinicShare.findUnique({ where: { tokenHash: sha256(token) } });
  if (!s || s.revokedAt || s.expiresAt.getTime() < Date.now()) return null;
  const controls = await getControls(d);
  if (!controls.features.clinic_qr.on) return null;
  await d.clinicShare.update({ where: { id: s.id }, data: { viewCount: s.viewCount + 1 } });
  return { card: await doctorCard(d, s.householdId, s.personId), expiresAt: s.expiresAt };
}
