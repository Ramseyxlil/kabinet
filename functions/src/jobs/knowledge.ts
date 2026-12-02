import type { Db } from "../../../api/src/lib/db.js";
import { chunkLeaflet, indexDocument, textHash } from "../../../api/src/lib/knowledge.js";
import { HELP_DOCS } from "../../../api/src/l10n/helpDocs.js";
import { getState, setState } from "../../../api/src/lib/agents.js";

// Fills Ask Kabinet's knowledge store: the help pages, then each stored leaflet that is not yet
// indexed. Unchanged documents are skipped by their text hash, so the job is safe to repeat.

export type PendingLeaflets = (limit: number) => Promise<{ productId: number; text: string }[]>;

/** Leaflets with good text and no chunks yet (raw SQL: the chunk table has a vector column). */
export const sqlPendingLeaflets =
  (d: Db): PendingLeaflets =>
  (limit) =>
    d.$queryRawUnsafe<{ productId: number; text: string }[]>(
      // Pick the ids first (on the productId index), then read only those texts: a join that carries
      // every leaflet's full text timed out at 60 seconds.
      `WITH todo AS (
         SELECT TOP (${Math.max(1, Math.min(limit, 200))}) l.productId FROM [dbo].[LeafletText] l
         WHERE l.status = 'ok' AND l.chars > 0
           AND NOT EXISTS (SELECT 1 FROM [dbo].[KnowledgeChunk] k WHERE k.productId = l.productId)
         ORDER BY l.productId)
       SELECT l.productId, l.text FROM [dbo].[LeafletText] l JOIN todo t ON t.productId = l.productId WHERE l.text IS NOT NULL`,
    );

export async function knowledgeIndex(d: Db, pending: PendingLeaflets, limit = 40): Promise<{ help: number; leaflets: number; chunks: number }> {
  let help = 0;
  let chunks = 0;
  // Help pages: re-indexed only when their text changes.
  const helpHash = textHash(HELP_DOCS.map((h) => `${h.title}|${h.text}`).join("||"));
  if ((await getState<string | null>(d, "knowledge-help", null)) !== helpHash) {
    for (const doc of HELP_DOCS) chunks += await indexDocument("help", doc.key, null, [{ section: doc.title, text: doc.text }]);
    help = HELP_DOCS.length;
    await setState(d, "knowledge-help", helpHash);
  }
  const rows = await pending(limit);
  for (const r of rows) {
    const parts = chunkLeaflet(r.text);
    // A leaflet without recognised sections is indexed as one plain chunk, so it is not picked again.
    chunks += await indexDocument("leaflet", `product:${r.productId}`, r.productId, parts.length ? parts : [{ section: "About this medicine", text: r.text.slice(0, 1400) }]);
  }
  return { help, leaflets: rows.length, chunks };
}
