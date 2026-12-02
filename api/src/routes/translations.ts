import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { db, type Db } from "../lib/db.js";
import { HttpError, requireAdmin } from "../auth.js";
import drafts from "../l10n/drafts.json" with { type: "json" };

// Yoruba, Hausa and Igbo app strings. Azure Translator drafts are bundled with the app and seeded
// here; a reviewer (owner or pharmacist) approves or corrects each one in Mission control. The app
// fetches approved text, so a fix reaches phones without a release. Safety text (red and emergency
// cards) is shown in a language only once approved; until then the app shows English.

export const REVIEW_LANGS = ["yo", "ha", "ig"] as const;
type Draft = { lang: string; key: string; source: string; draft: string; safety: boolean };

/** Adds drafts for new keys and refreshes drafts whose English changed. Never touches approved text. */
export async function seedTranslations(d: Db, list: Draft[] = drafts as Draft[]): Promise<{ added: number; updated: number }> {
  const existing = await d.translationString.findMany({ select: { id: true, lang: true, key: true, source: true, status: true } });
  const byKey = new Map(existing.map((e) => [`${e.lang}:${e.key}`, e]));
  let added = 0;
  let updated = 0;
  for (const t of list) {
    const e = byKey.get(`${t.lang}:${t.key}`);
    if (!e) {
      await d.translationString.create({ data: { lang: t.lang, key: t.key, source: t.source, draft: t.draft, safety: t.safety } });
      added++;
    } else if (e.source !== t.source) {
      // The English changed: the old translation no longer fits, so it goes back for review.
      await d.translationString.update({ where: { id: e.id }, data: { source: t.source, draft: t.draft, safety: t.safety, status: "draft", text: null } });
      updated++;
    }
  }
  return { added, updated };
}

const Review = z.object({ status: z.enum(["approved", "rejected", "draft"]), text: z.string().min(1).max(2000).optional(), note: z.string().max(500).optional() });

export async function translationRoutes(app: FastifyInstance) {
  // Public: the approved strings for one language. No account needed (guests use the app too).
  app.get("/api/translations/:lang", async (req) => {
    const { lang } = z.object({ lang: z.enum(REVIEW_LANGS) }).parse(req.params);
    const rows = await db().translationString.findMany({ where: { lang, status: "approved" }, select: { key: true, text: true, draft: true, safety: true, updatedAt: true } });
    return {
      lang,
      strings: Object.fromEntries(rows.map((r) => [r.key, { text: r.text ?? r.draft, reviewed: true, safety: r.safety }])),
      updatedAt: rows.reduce((a, r) => (r.updatedAt > a ? r.updatedAt : a), new Date(0)).toISOString(),
    };
  });

  await app.register(async (admin) => {
    admin.addHook("preHandler", requireAdmin);

    admin.get("/api/admin/v2/translations", async (req) => {
      const q = z.object({ lang: z.enum(REVIEW_LANGS).optional(), status: z.enum(["draft", "approved", "rejected"]).optional(), safety: z.enum(["true", "false"]).optional() }).parse(req.query);
      const d = db();
      const where = { ...(q.lang ? { lang: q.lang } : {}), ...(q.status ? { status: q.status } : {}), ...(q.safety ? { safety: q.safety === "true" } : {}) };
      const items = await d.translationString.findMany({ where, orderBy: [{ safety: "desc" }, { key: "asc" }], take: 500 });
      const counts = await d.translationString.groupBy({ by: ["lang", "status"], _count: { _all: true } });
      return { items, counts: counts.map((c) => ({ lang: c.lang, status: c.status, n: c._count._all })) };
    });

    admin.put("/api/admin/v2/translations/:id", async (req) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const b = Review.parse(req.body);
      const d = db();
      const row = await d.translationString.findUnique({ where: { id } });
      if (!row) throw new HttpError(404, "translation_not_found");
      const text = b.text ?? row.text ?? row.draft;
      const updated = await d.translationString.update({
        where: { id },
        data: { status: b.status, text: b.status === "approved" ? text : row.text, reviewedBy: reviewer(req), reviewedAt: new Date() },
      });
      await d.auditLog.create({ data: { actor: reviewer(req), action: `translation_${b.status}`, target: `${row.lang}:${row.key}`, reason: b.note ?? null } });
      return { item: updated };
    });
  });
}

const reviewer = (req: FastifyRequest) => req.admin?.email ?? req.admin?.oid ?? "admin";
