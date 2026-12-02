// What Ask Kabinet may answer from: chunks of the stored leaflets and the help docs, each with its
// section, embedded with text-embedding-3-small (512 dimensions) and searched by cosine distance.
// In production the chunks live in Azure SQL (VECTOR(512)); tests use the in-memory store.
import { createHash } from "node:crypto";
import { getBearerTokenProvider } from "@azure/identity";
import { AzureOpenAI } from "openai";
import { azureCredential } from "./azure.js";
import { db } from "./db.js";
import { env } from "./config.js";

export const EMBED_DIMS = 512;
export type Chunk = { source: "leaflet" | "help"; key: string; productId: number | null; section: string; ord: number; text: string };
export type Hit = Chunk & { distance: number };

// ---------------- chunking ----------------

/** SmPC and PIL headings that start a section. The section name is kept with each chunk. */
const HEADINGS: [RegExp, string][] = [
  [/\b4\.1\.?\s*therapeutic indications|\bwhat .{0,40} is (used )?for\b|\bindications\b/i, "Indications"],
  [/\b4\.2\.?\s*posology|\bposology and method of administration|\bhow to (take|use)\b|\bdosage and administration\b/i, "How to take"],
  [/\b4\.3\.?\s*contraindications|\bdo not (take|use) .{0,40} if\b|\bcontraindications\b/i, "Do not take if"],
  [/\b4\.4\.?\s*special warnings|\bwarnings and precautions\b/i, "Warnings"],
  [/\b4\.5\.?\s*interaction|\bother medicines and\b|\binteractions? with other\b/i, "Other medicines"],
  [/\b4\.6\.?\s*(fertility, )?pregnancy|\bpregnancy(, breast-?feeding)? and (breast-?feeding|fertility)\b/i, "Pregnancy and breastfeeding"],
  [/\b4\.7\.?\s*effects on ability to drive|\bdriving and using machines\b/i, "Driving"],
  [/\b4\.8\.?\s*undesirable effects|\bpossible side effects\b|\bside effects\b/i, "Side effects"],
  [/\b4\.9\.?\s*overdose|\bif you take more .{0,30} than you should\b/i, "Overdose"],
  [/\b6\.4\.?\s*special precautions for storage|\bhow to store\b|\bstorage\b/i, "Storage"],
];

const MAX_CHARS = 1400;

/** Splits leaflet text into chunks of at most ~1,400 characters, each tagged with its section. */
export function chunkLeaflet(text: string): { section: string; text: string }[] {
  const clean = text.replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (!clean) return [];
  // Find heading positions.
  const marks: { at: number; section: string }[] = [];
  for (const [rx, name] of HEADINGS) {
    const g = new RegExp(rx.source, "gi");
    let m: RegExpExecArray | null;
    while ((m = g.exec(clean))) {
      marks.push({ at: m.index, section: name });
      break; // the first occurrence of each heading starts its section
    }
  }
  marks.sort((a, b) => a.at - b.at);
  const sections: { section: string; text: string }[] = [];
  if (!marks.length || marks[0]!.at > 0) sections.push({ section: "About this medicine", text: clean.slice(0, marks[0]?.at ?? clean.length) });
  marks.forEach((m, i) => sections.push({ section: m.section, text: clean.slice(m.at, marks[i + 1]?.at ?? clean.length) }));
  const out: { section: string; text: string }[] = [];
  for (const s of sections) {
    const t = s.text.trim();
    if (t.length < 40) continue;
    // Split long sections on sentence ends, never mid-sentence.
    let cur = "";
    for (const sentence of t.split(/(?<=[.!?])\s+/)) {
      if (cur && cur.length + sentence.length + 1 > MAX_CHARS) {
        out.push({ section: s.section, text: cur });
        cur = "";
      }
      cur = cur ? `${cur} ${sentence}` : sentence;
      while (cur.length > MAX_CHARS * 1.5) {
        out.push({ section: s.section, text: cur.slice(0, MAX_CHARS) });
        cur = cur.slice(MAX_CHARS);
      }
    }
    if (cur.trim().length >= 40) out.push({ section: s.section, text: cur.trim() });
  }
  return out;
}

// ---------------- embeddings ----------------

export interface Embedder {
  embed(texts: string[]): Promise<number[][]>;
}

class AzureEmbedder implements Embedder {
  private client = new AzureOpenAI({
    endpoint: env.openAiEndpoint,
    deployment: process.env.OPENAI_EMBEDDING_DEPLOYMENT ?? "text-embedding-3-small",
    apiVersion: "2025-04-01-preview",
    azureADTokenProvider: getBearerTokenProvider(azureCredential(), "https://cognitiveservices.azure.com/.default"),
  });
  async embed(texts: string[]): Promise<number[][]> {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += 64) {
      const r = await this.client.embeddings.create({ model: process.env.OPENAI_EMBEDDING_DEPLOYMENT ?? "text-embedding-3-small", input: texts.slice(i, i + 64), dimensions: EMBED_DIMS });
      out.push(...r.data.map((d) => d.embedding));
    }
    return out;
  }
}

let embedder: Embedder | undefined;
export const embedderClient = (): Embedder => (embedder ??= new AzureEmbedder());
export const setEmbedder = (e: Embedder | undefined) => void (embedder = e);

// ---------------- storage and search ----------------

export interface KnowledgeStore {
  /** Replaces all chunks for one source document (a product's leaflet or one help doc). */
  replace(source: Chunk["source"], key: string, chunks: (Chunk & { vector: number[] })[]): Promise<void>;
  search(vector: number[], o: { k: number; productIds?: number[] | null; includeHelp?: boolean }): Promise<Hit[]>;
  /** The text hash stored for a document, so unchanged documents are not embedded again. */
  hashOf(source: Chunk["source"], key: string): Promise<string | null>;
}

export const textHash = (s: string) => createHash("sha256").update(s).digest("hex");

export class SqlKnowledgeStore implements KnowledgeStore {
  async replace(source: Chunk["source"], key: string, chunks: (Chunk & { vector: number[] })[]) {
    const d = db();
    await d.$executeRawUnsafe(`DELETE FROM [dbo].[KnowledgeChunk] WHERE source = @P1 AND docKey = @P2`, source, key);
    const hash = textHash(chunks.map((c) => c.text).join("\n"));
    for (const c of chunks) {
      await d.$executeRawUnsafe(
        `INSERT INTO [dbo].[KnowledgeChunk] (source, docKey, productId, section, ord, text, docHash, embedding) VALUES (@P1, @P2, @P3, @P4, @P5, @P6, @P7, CAST(@P8 AS VECTOR(${EMBED_DIMS})))`,
        source,
        key,
        c.productId,
        c.section.slice(0, 120),
        c.ord,
        c.text.slice(0, 4000),
        hash,
        JSON.stringify(c.vector),
      );
    }
  }

  async search(vector: number[], o: { k: number; productIds?: number[] | null; includeHelp?: boolean }): Promise<Hit[]> {
    const ids = (o.productIds ?? []).filter((n) => Number.isInteger(n)).slice(0, 20);
    const where = ids.length
      ? `(source = 'leaflet' AND productId IN (${ids.join(",")}))${o.includeHelp ? " OR source = 'help'" : ""}`
      : o.includeHelp === false
        ? "source = 'leaflet'"
        : "1 = 1";
    const rows = await db().$queryRawUnsafe<{ source: Chunk["source"]; docKey: string; productId: number | null; section: string; ord: number; text: string; distance: number }[]>(
      `SELECT TOP (${Math.max(1, Math.min(o.k, 20))}) source, docKey, productId, section, ord, text, VECTOR_DISTANCE('cosine', embedding, CAST(@P1 AS VECTOR(${EMBED_DIMS}))) AS distance
       FROM [dbo].[KnowledgeChunk] WHERE embedding IS NOT NULL AND (${where}) ORDER BY distance ASC`,
      JSON.stringify(vector),
    );
    return rows.map((r) => ({ source: r.source, key: r.docKey, productId: r.productId, section: r.section, ord: r.ord, text: r.text, distance: Number(r.distance) }));
  }

  async hashOf(source: Chunk["source"], key: string): Promise<string | null> {
    const r = await db().$queryRawUnsafe<{ docHash: string }[]>(`SELECT TOP 1 docHash FROM [dbo].[KnowledgeChunk] WHERE source = @P1 AND docKey = @P2`, source, key);
    return r[0]?.docHash ?? null;
  }
}

/** For tests and local development: the same behaviour in memory. */
export class MemoryKnowledgeStore implements KnowledgeStore {
  rows: (Chunk & { vector: number[]; hash: string })[] = [];
  async replace(source: Chunk["source"], key: string, chunks: (Chunk & { vector: number[] })[]) {
    this.rows = this.rows.filter((r) => !(r.source === source && r.key === key));
    const hash = textHash(chunks.map((c) => c.text).join("\n"));
    this.rows.push(...chunks.map((c) => ({ ...c, hash })));
  }
  async search(vector: number[], o: { k: number; productIds?: number[] | null; includeHelp?: boolean }) {
    const ids = o.productIds ?? [];
    return this.rows
      .filter((r) => (ids.length ? (r.source === "leaflet" && ids.includes(r.productId ?? -1)) || (o.includeHelp && r.source === "help") : o.includeHelp === false ? r.source === "leaflet" : true))
      .map((r) => ({ ...r, distance: cosineDistance(vector, r.vector) }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, o.k)
      .map(({ vector: _v, hash: _h, ...rest }) => rest);
  }
  async hashOf(source: Chunk["source"], key: string) {
    return this.rows.find((r) => r.source === source && r.key === key)?.hash ?? null;
  }
}

export function cosineDistance(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na && nb ? 1 - dot / Math.sqrt(na * nb) : 1;
}

let store: KnowledgeStore | undefined;
export const knowledgeStore = (): KnowledgeStore => (store ??= new SqlKnowledgeStore());
export const setKnowledgeStore = (s: KnowledgeStore | undefined) => void (store = s);

/** Embeds and stores one document's chunks, unless its text is unchanged. Returns the chunk count. */
export async function indexDocument(source: Chunk["source"], key: string, productId: number | null, parts: { section: string; text: string }[], force = false): Promise<number> {
  const s = knowledgeStore();
  const hash = textHash(parts.map((p) => p.text).join("\n"));
  if (!force && (await s.hashOf(source, key)) === hash) return 0;
  if (!parts.length) {
    await s.replace(source, key, []);
    return 0;
  }
  const vectors = await embedderClient().embed(parts.map((p) => `${p.section}\n${p.text}`));
  await s.replace(
    source,
    key,
    parts.map((p, i) => ({ source, key, productId, section: p.section, ord: i, text: p.text, vector: vectors[i]! })),
  );
  return parts.length;
}
