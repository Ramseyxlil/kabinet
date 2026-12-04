import { requireBatchCheck } from "../lib/alertActions.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getSecret } from "../lib/azure.js";
import { blobs } from "../lib/blob.js";
import { fixedLimits } from "../lib/config.js";
import { db } from "../lib/db.js";
import { js, pj } from "../lib/json.js";
import { ChecksPausedError, ensureTokenBudget, modelClient } from "../lib/model.js";
import { readPack, type PackFields } from "../lib/vision.js";
import { watDayKey } from "../lib/dates.js";
import { actor, HttpError } from "../auth.js";
import { runCheck, type ConfirmedFields } from "../services/check.js";
import { loadRulePerson } from "../services/persons.js";
import { Health } from "./persons.js";
import type { RulePerson } from "../rules/engine.js";
import { getControls } from "../lib/appControls.js";

export const Fields = z.object({
  name: z.string().max(300).nullable(),
  activeIngredients: z.array(z.string().max(120)).max(12).default([]),
  strength: z.string().max(300).nullable().default(null),
  form: z.string().max(120).nullable().default(null),
  nrn: z.string().max(60).nullable(),
  batch: z.string().max(60).nullable().default(null),
  manufactureDate: z.string().max(60).nullable().default(null),
  expiryDate: z.string().max(60).nullable().default(null),
});

const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp", "image/heic"]);

export async function dailyCap(): Promise<number> {
  return Number(await getSecret("config-snaps-per-day", 5 * 60 * 1000)) || 20;
}

async function featureOn(f: "snaps"): Promise<void> {
  const c = await getControls(db());
  if (!c.features[f].on) throw new HttpError(503, "feature_off", c.features[f].message.en);
}

async function enforceCap(a: ReturnType<typeof actor>): Promise<void> {
  let since = new Date(`${watDayKey()}T00:00:00+01:00`);
  if (a.memberId) {
    const m = await db().member.findUnique({ where: { id: a.memberId }, select: { snapCapResetAt: true, isReviewer: true } });
    if (m?.snapCapResetAt && m.snapCapResetAt > since) since = m.snapCapResetAt;
    // The Play review and test account runs the full device matrix many times a day.
    if (m?.isReviewer) return;
  }
  const where = a.householdId ? { householdId: a.householdId, createdAt: { gte: since } } : { deviceId: a.deviceId!, householdId: null, createdAt: { gte: since } };
  const n = await db().snap.count({ where });
  if (n >= (await dailyCap())) throw new HttpError(429, "snap_limit", "You have reached today's limit of checks. Try again tomorrow.");
}

async function readImages(req: FastifyRequest): Promise<{ images: { buf: Buffer; type: string; name: string }[]; fields: Record<string, string> }> {
  const images: { buf: Buffer; type: string; name: string }[] = [];
  const fields: Record<string, string> = {};
  for await (const part of req.parts({ limits: { fileSize: fixedLimits.maxPhotoBytes, files: 3, fields: 10 } })) {
    if (part.type === "file") {
      if (!ALLOWED.has(part.mimetype)) throw new HttpError(415, "unsupported_image");
      const buf = await part.toBuffer();
      if (part.file.truncated) throw new HttpError(413, "image_too_large");
      images.push({ buf, type: part.mimetype, name: part.fieldname });
    } else {
      fields[part.fieldname] = String(part.value);
    }
  }
  return { images, fields };
}

function ownsSnap(snap: { householdId: string | null; deviceId: string | null }, a: ReturnType<typeof actor>): boolean {
  return (!!snap.householdId && snap.householdId === a.householdId) || (!!snap.deviceId && snap.deviceId === a.deviceId);
}

export async function snapRoutes(app: FastifyInstance) {
  app.post("/api/snaps", { config: { rateLimit: { max: 15, timeWindow: "1 minute" } } }, async (req, reply) => {
    const a = actor(req);
    await featureOn("snaps");
    await enforceCap(a);
    try {
      await ensureTokenBudget();
    } catch (e) {
      if (e instanceof ChecksPausedError) return reply.code(503).send({ code: "checks_paused", message: "Checks are paused for today. You can still type the NAFDAC number.", canTypeNrn: true });
      throw e;
    }
    const t0 = Date.now();
    const { images, fields } = await readImages(req);
    if (!images.length) throw new HttpError(400, "photo_required");
    const id = randomUUID();
    const day = watDayKey();
    const paths: string[] = [];
    await Promise.all(
      images.slice(0, 2).map(async (img, i) => {
        const ext = img.type.split("/")[1] ?? "jpg";
        const p = `${day}/${id}/${i === 0 ? "front" : "side"}.${ext}`;
        paths.push(p);
        await blobs().put("pack-photos", p, img.buf, img.type);
      }),
    );
    const tUpload = Date.now() - t0;
    const t1 = Date.now();
    const { fields: extracted, usage } = await readPack(modelClient(), images.slice(0, 2).map((i) => `data:${i.type};base64,${i.buf.toString("base64")}`));
    const tVision = Date.now() - t1;
    // When a NAFDAC alert lists batches for this product, the batch is always checked by the person.
    await requireBatchCheck(db(), extracted);
    const personId = fields.personId && /^[0-9a-f-]{36}$/i.test(fields.personId) ? fields.personId : null;
    await db().snap.create({
      data: {
        id,
        householdId: a.householdId,
        memberId: a.memberId,
        deviceId: a.deviceId,
        personId,
        photoPaths: js(paths.sort()),
        extracted: js(extracted),
        timings: js({ upload: tUpload, vision: tVision }),
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        modelCalls: 1,
        status: "extracted",
      },
    });
    return { snapId: id, fields: extracted, timings: { upload: tUpload, vision: tVision } };
  });

  /**
   * A guest (no account) keeps people and packs on the phone. So the checks still run against the
   * person (age, pregnancy, allergies, conditions) and their active cabinet (duplicates), the app
   * sends them with the check. They are used for this check only, never stored, and ignored for a
   * signed-in household, whose data comes from the server.
   */
  const GuestPack = z.object({ name: z.string().max(200), ingredients: z.array(z.string().max(120)).max(30), nrn: z.string().max(40).nullable().optional(), batch: z.string().max(60).nullable().optional() });
  const Guest = z.object({ person: z.object({ displayName: z.string().max(80), health: Health }).nullable().optional(), cabinet: z.array(GuestPack).max(200).default([]) });
  const Confirm = z.object({ fields: Fields, personId: z.string().uuid().nullable().optional(), lang: z.enum(["en", "pcm", "yo", "ha", "ig"]).default("en"), guest: Guest.optional() });

  async function confirm(snapId: string, body: z.infer<typeof Confirm>, a: ReturnType<typeof actor>) {
    const d = db();
    const snap = await d.snap.findUnique({ where: { id: snapId } });
    if (!snap || !ownsSnap(snap, a)) throw new HttpError(404, "snap_not_found");
    const guest = a.householdId ? undefined : body.guest;
    const person = a.householdId
      ? await loadRulePerson(d, a.householdId, body.personId ?? null)
      : guest?.person
        ? { id: "guest", displayName: guest.person.displayName, health: guest.person.health as RulePerson["health"] }
        : null;
    const controls = await getControls(d);
    // Explanations exist in English and Pidgin; the app shows reviewed translations for the others.
    const lang = body.lang === "pcm" ? "pcm" : "en";
    const result = await runCheck(d, body.fields as ConfirmedFields, {
      householdId: a.householdId,
      person,
      lang,
      withExplanation: controls.features.explanations.on,
      // Each guest pack needs its own id: the duplicate rule skips a cabinet pack whose id equals the
      // new pack's, and two missing ids would be equal, so every guest duplicate would be missed.
      guestCabinet: guest?.cabinet.map((p, i) => ({ id: `guest-${i}`, name: p.name, ingredients: p.ingredients, nrn: p.nrn ?? null, batch: p.batch ?? null })),
    });
    const prior = pj<Record<string, number>>(snap.timings, {});
    await d.snap.update({
      where: { id: snapId },
      data: {
        confirmed: js(body.fields),
        personId: a.householdId ? (body.personId ?? null) : null,
        productId: result.product?.id ?? null,
        nrn: result.pack.nrn,
        verdict: result.verdict,
        reasons: js(result.reasons),
        timings: js({ ...prior, ...result.timings }),
        promptTokens: snap.promptTokens + (result.explanation?.usage.promptTokens ?? 0),
        completionTokens: snap.completionTokens + (result.explanation?.usage.completionTokens ?? 0),
        modelCalls: snap.modelCalls + (result.explanation && !result.explanation.cacheHit && result.explanation.generated ? 1 : 0),
        cacheHit: !!result.explanation?.cacheHit,
        status: "confirmed",
      },
    });
    return { snapId, ...result };
  }

  app.post("/api/snaps/:id/confirm", async (req) => {
    const { id } = req.params as { id: string };
    return confirm(id, Confirm.parse(req.body), actor(req));
  });

  /** Typed NAFDAC number, no photo. Works even when model checks are paused. */
  app.post("/api/snaps/manual", { config: { rateLimit: { max: 15, timeWindow: "1 minute" } } }, async (req) => {
    const a = actor(req);
    await featureOn("snaps");
    await enforceCap(a);
    const body = Confirm.parse(req.body);
    const id = randomUUID();
    await db().snap.create({ data: { id, householdId: a.householdId, memberId: a.memberId, deviceId: a.deviceId, personId: a.householdId ? (body.personId ?? null) : null, source: "typed", status: "extracted" } });
    return confirm(id, body, a);
  });
}
