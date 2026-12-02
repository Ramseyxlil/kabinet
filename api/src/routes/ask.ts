import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { db } from "../lib/db.js";
import { flagOn, getControls } from "../lib/appControls.js";
import { HttpError } from "../auth.js";
import { askKabinet } from "../services/ask.js";

// Ask Kabinet. No account needed (guests send the products in their cabinet). The question and the
// answer are never stored or logged; only the kind of answer is counted.
const AskIn = z.object({
  question: z.string().min(2).max(1000),
  lang: z.enum(["en", "pcm", "yo", "ha", "ig"]).default("en"),
  productIds: z.array(z.number().int().positive()).max(20).optional(),
});

async function askOn(req: FastifyRequest): Promise<void> {
  const c = await getControls(db());
  const on = flagOn("ask_kabinet", c.features.ask_kabinet, { memberId: req.member?.sub ?? null, deviceId: req.deviceId ?? null, appVersion: String(req.headers["x-app-version"] ?? "") || null });
  if (!on) throw new HttpError(503, "feature_off", c.features.ask_kabinet.message.en);
}

export async function askRoutes(app: FastifyInstance) {
  app.post("/api/ask", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    await askOn(req);
    const body = AskIn.parse(req.body);
    const d = db();
    // Product names for the citations: from the ids the person sent (their own cabinet).
    const products = body.productIds?.length ? await d.product.findMany({ where: { id: { in: body.productIds } }, select: { id: true, name: true } }) : [];
    const result = await askKabinet({ question: body.question, lang: body.lang, productIds: body.productIds, productNames: Object.fromEntries(products.map((p) => [p.id, p.name])) });
    await d.event
      .create({ data: { type: "ask", householdId: req.member?.hh ?? null, props: JSON.stringify({ kind: result.kind, lang: body.lang, scoped: !!body.productIds?.length }) } })
      .catch(() => undefined);
    return result;
  });
}
