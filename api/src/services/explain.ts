import { blobs } from "../lib/blob.js";
import { sha256 } from "../lib/crypto.js";
import type { Db } from "../lib/db.js";
import { buildExplanation, EXPLAIN_PROMPT_VERSION, NO_LEAFLET } from "../lib/explain.js";
import { pj } from "../lib/json.js";
import { ChecksPausedError, ensureTokenBudget, modelClient, type Usage } from "../lib/model.js";
import { speech } from "../lib/speech.js";
import type { Lang } from "../rules/engine.js";

export type ExplainOut = {
  productId: number | null;
  lang: Lang;
  text: string;
  quotes: string[];
  hasLeaflet: boolean;
  audioUrl: string | null;
  durationMs: number | null;
  generated: boolean;
  cacheHit: boolean;
  paused: boolean;
  usage: Usage;
};

const zero: Usage = { promptTokens: 0, completionTokens: 0 };

async function voice(text: string, lang: Lang, path: string): Promise<{ url: string; durationMs: number } | null> {
  try {
    if (!(await blobs().exists("voice", path))) {
      const { audio, durationMs } = await speech().synthesize(text, lang);
      await blobs().put("voice", path, audio, "audio/mpeg");
      return { url: await blobs().readUrl("voice", path, 60), durationMs };
    }
    return { url: await blobs().readUrl("voice", path, 60), durationMs: -1 };
  } catch (e) {
    console.error("voice failed", e);
    return null;
  }
}

/** Plain-language explanation for a product, cached by product, language and leaflet hash. */
export async function explainProduct(d: Db, productId: number | null, lang: Lang, opts: { withAudio?: boolean } = {}): Promise<ExplainOut> {
  const withAudio = opts.withAudio ?? true;
  const leaflet = productId ? await d.leafletText.findUnique({ where: { productId } }) : null;
  const text = leaflet?.status === "ok" ? leaflet.text : null;
  if (!text) {
    const path = `none/${lang}/${sha256(NO_LEAFLET[lang]).slice(0, 16)}.mp3`;
    const v = withAudio ? await voice(NO_LEAFLET[lang], lang, path) : null;
    return { productId, lang, text: NO_LEAFLET[lang], quotes: [], hasLeaflet: false, audioUrl: v?.url ?? null, durationMs: v?.durationMs ?? null, generated: false, cacheHit: false, paused: false, usage: zero };
  }
  const textHash = sha256(`${EXPLAIN_PROMPT_VERSION}|${lang}|${text}`);
  const cached = await d.explainCache.findUnique({ where: { productId_lang_textHash: { productId: productId!, lang, textHash } } });
  if (cached?.hidden) {
    const text = lang === "pcm" ? "We dey check this explanation again. For now, follow the dose wey dey the pack, and ask your pharmacist." : "We are checking this explanation again. For now, follow the dose printed on the pack, and ask your pharmacist.";
    return { productId, lang, text, quotes: pj<string[]>(cached.quotes, []), hasLeaflet: true, audioUrl: null, durationMs: null, generated: false, cacheHit: true, paused: false, usage: zero };
  }
  if (cached) {
    const url = cached.audioPath ? await blobs().readUrl("voice", cached.audioPath, 60).catch(() => null) : null;
    return { productId, lang, text: cached.text, quotes: pj<string[]>(cached.quotes, []), hasLeaflet: true, audioUrl: url, durationMs: cached.durationMs, generated: true, cacheHit: true, paused: false, usage: zero };
  }
  try {
    await ensureTokenBudget();
  } catch (e) {
    if (e instanceof ChecksPausedError) {
      return { productId, lang, text: lang === "pcm" ? "Explanation don pause for today. Follow the dose wey dey the pack, and ask your pharmacist." : "Explanations are paused for today. Follow the dose printed on the pack, and ask your pharmacist.", quotes: [], hasLeaflet: true, audioUrl: null, durationMs: null, generated: false, cacheHit: false, paused: true, usage: zero };
    }
    throw e;
  }
  const ex = await buildExplanation(modelClient(), text, lang);
  const audioPath = `p${productId}/${lang}/${textHash.slice(0, 24)}.mp3`;
  const v = withAudio ? await voice(ex.text, lang, audioPath) : null;
  await d.explainCache
    .create({ data: { productId: productId!, lang, textHash, text: ex.text, quotes: JSON.stringify(ex.quotes), audioPath: v ? audioPath : null, durationMs: v?.durationMs ?? null } })
    .catch(() => undefined);
  return { productId, lang, text: ex.text, quotes: ex.quotes, hasLeaflet: true, audioUrl: v?.url ?? null, durationMs: v?.durationMs ?? null, generated: ex.usedModel, cacheHit: false, paused: false, usage: ex.usage ?? zero };
}
