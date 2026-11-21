import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { blobs } from "../lib/blob.js";
import { fixedLimits } from "../lib/config.js";
import { decryptJson, encryptJson } from "../lib/crypto.js";
import { db } from "../lib/db.js";
import { js } from "../lib/json.js";
import { ChecksPausedError, ensureTokenBudget, modelClient } from "../lib/model.js";
import { readDocument, type DocFields } from "../lib/vision.js";
import { HttpError, member, requireMember } from "../auth.js";
import { encryptHealth, requireConsent, toPersonOut } from "../services/persons.js";
import { getControls } from "../lib/appControls.js";

export async function documentRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireMember);

  /** Snap a prescription, hospital note or lab result. Nothing is saved to a person until the user ticks items. */
  app.post("/api/documents", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const c = member(req);
    const d = db();
    const controls = await getControls(d);
    if (!controls.features.documents.on) throw new HttpError(503, "feature_off", controls.features.documents.message.en);
    await requireConsent(d, c.hh);
    try {
      await ensureTokenBudget();
    } catch (e) {
      if (e instanceof ChecksPausedError) return reply.code(503).send({ code: "checks_paused", message: "Reading documents is paused for today." });
      throw e;
    }
    const images: { buf: Buffer; type: string }[] = [];
    let personId: string | null = null;
    for await (const part of req.parts({ limits: { fileSize: fixedLimits.maxPhotoBytes, files: 3 } })) {
      if (part.type === "file") {
        if (!/^image\/(jpeg|png|webp)$/.test(part.mimetype)) throw new HttpError(415, "unsupported_image");
        images.push({ buf: await part.toBuffer(), type: part.mimetype });
      } else if (part.fieldname === "personId") personId = String(part.value) || null;
    }
    if (!images.length) throw new HttpError(400, "photo_required");
    const id = randomUUID();
    const paths = await Promise.all(
      images.map(async (img, i) => {
        const p = `${c.hh}/${id}/${i}.${img.type.split("/")[1]}`;
        await blobs().put("doc-photos", p, img.buf, img.type);
        return p;
      }),
    );
    const { fields } = await readDocument(modelClient(), images.map((i) => `data:${i.type};base64,${i.buf.toString("base64")}`));
    await d.document.create({ data: { id, householdId: c.hh, personId, photoPaths: js(paths), extractedEnc: await encryptJson(fields) } });
    return { documentId: id, items: fields };
  });

  const Save = z.object({
    personId: z.string().uuid(),
    conditions: z.array(z.string().min(1).max(80)).max(30).default([]),
    allergies: z.array(z.string().min(1).max(60)).max(30).default([]),
  });

  /** Saves only the items the user ticked. */
  app.post("/api/documents/:id/save", async (req) => {
    const c = member(req);
    const { id } = req.params as { id: string };
    const body = Save.parse(req.body);
    const d = db();
    await requireConsent(d, c.hh);
    const doc = await d.document.findFirst({ where: { id, householdId: c.hh, deletedAt: null } });
    if (!doc) throw new HttpError(404, "document_not_found");
    const p = await d.person.findFirst({ where: { id: body.personId, householdId: c.hh, deletedAt: null } });
    if (!p) throw new HttpError(404, "person_not_found");
    const extracted = doc.extractedEnc ? await decryptJson<DocFields>(doc.extractedEnc) : null;
    const allowedC = new Set((extracted?.conditions ?? []).map((x) => x.name));
    const allowedA = new Set((extracted?.allergies ?? []).map((x) => x.name));
    const health = (await toPersonOut(p)).health;
    const conditions = [...new Set([...(health.conditions ?? []), ...body.conditions.filter((x) => allowedC.has(x))])];
    const allergies = [...new Set([...(health.allergies ?? []), ...body.allergies.filter((x) => allowedA.has(x))])];
    const updated = await d.person.update({ where: { id: p.id }, data: { healthEnc: await encryptHealth({ ...health, conditions, allergies }) } });
    await d.document.update({ where: { id }, data: { savedAt: new Date(), personId: p.id } });
    return { person: await toPersonOut(updated) };
  });
}
