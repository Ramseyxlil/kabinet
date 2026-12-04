import type { Db } from "../../../api/src/lib/db.js";
import { blobs } from "../../../api/src/lib/blob.js";
import { getState, setState, agentRun } from "../../../api/src/lib/agents.js";
import { requestApproval } from "../../../api/src/lib/approvals.js";
import { sha256 } from "../../../api/src/lib/crypto.js";
import { fetchGreenbookDetail, fetchGreenbookPage, mapGreenbookRow, type GreenbookPage, type GreenbookRow } from "../../../api/src/lib/greenbook.js";
import { fetchLeafletText } from "../../../api/src/lib/leaflet.js";
import type { ModelClient } from "../../../api/src/lib/model.js";
import { deadline, Run, type Logger } from "./syncRun.js";

export const PAGE_SIZE = 100;
const REQUIRED_KEYS = ["product_id", "product_name", "NAFDAC"] as const;

type ListCheckpoint = { start: number; total: number | null; passStartedAt: string | null };
export type Frozen = { since: string; reason: string } | null;

/** Upserts one page of Greenbook rows. Unchanged rows only get lastSeenAt bumped. Never deletes. */
export async function upsertRows(d: Db, rows: GreenbookRow[], run: { inc(k: string, n?: number): void }): Promise<{ parseErrors: number; smpcChanged: number[] }> {
  let parseErrors = 0;
  const mapped = new Map<number, ReturnType<typeof mapGreenbookRow>>();
  for (const r of rows) {
    try {
      mapped.set(r.product_id, mapGreenbookRow(r));
    } catch {
      parseErrors++;
    }
  }
  const list = [...mapped.values()];
  const existing = await d.product.findMany({ where: { greenbookId: { in: list.map((m) => m.greenbookId) } }, select: { id: true, greenbookId: true, contentHash: true, smpcUrl: true } });
  const byGb = new Map(existing.map((e) => [e.greenbookId, e]));
  const unchanged: number[] = [];
  const smpcChanged: number[] = [];
  for (const m of list) {
    const e = byGb.get(m.greenbookId);
    if (!e) {
      try {
        await d.product.create({ data: m });
        run.inc("created");
      } catch (err) {
        if (!String(err).includes("Unique constraint")) throw err;
        await d.product.update({ where: { greenbookId: m.greenbookId }, data: { ...m, lastSeenAt: new Date() } });
        run.inc("updated");
      }
    } else if (e.contentHash !== m.contentHash) {
      await d.product.update({ where: { id: e.id }, data: { ...m, lastSeenAt: new Date() } });
      if ((e.smpcUrl ?? null) !== (m.smpcUrl ?? null)) smpcChanged.push(e.id);
      run.inc("updated");
    } else unchanged.push(e.id);
  }
  if (unchanged.length) {
    await d.product.updateMany({ where: { id: { in: unchanged } }, data: { lastSeenAt: new Date() } });
    run.inc("unchanged", unchanged.length);
  }
  if (parseErrors) run.inc("parse_errors", parseErrors);
  return { parseErrors, smpcChanged };
}

/** Looks for signs that the Greenbook site changed under us. Returns a reason, or null if healthy. */
export function pageAnomaly(page: GreenbookPage, start: number, knownCount: number, parseErrors: number): string | null {
  if (!page.data.length && start < (page.recordsTotal || 1)) return `The list returned zero rows at position ${start}.`;
  if (knownCount > 0 && page.recordsTotal < knownCount * 0.95) return `The product count dropped from ${knownCount} to ${page.recordsTotal} (more than 5%).`;
  const missing = REQUIRED_KEYS.filter((k) => page.data.some((r) => (r as Record<string, unknown>)[k] === undefined));
  if (missing.length) return `Field shape changed: rows are missing ${missing.join(", ")}.`;
  if (page.data.length && parseErrors / page.data.length > 0.05) return `Parse errors on ${parseErrors} of ${page.data.length} rows.`;
  return null;
}

/** LEDGER and CORE's two independent reads of the site (different page sizes): null when both look right. */
export async function greenbookHealthCheck(d: Db): Promise<string | null> {
  const known = await d.product.count();
  const first = pageAnomaly(await fetchGreenbookPage(0, PAGE_SIZE), 0, known, 0);
  if (first) return first;
  return pageAnomaly(await fallbackPage(0), 0, known, 0);
}

/** Fallback parser: a second request with different ordering and page size, read leniently. */
async function fallbackPage(start: number): Promise<GreenbookPage> {
  return fetchGreenbookPage(start, 50);
}

async function freeze(d: Db, reason: string, log: Logger): Promise<void> {
  await setState(d, "greenbook-frozen", { since: new Date().toISOString(), reason } satisfies Frozen);
  log("greenbook frozen", { reason });
  await requestApproval(d, {
    kind: "greenbook_unfreeze",
    title: "Greenbook sync is frozen",
    summary: "The NAFDAC Greenbook site looks different from what the sync expects, and the fallback parser did not fix it. The sync stopped writing. All existing products are kept and checks keep working on the last good data.",
    evidence: [{ label: "What looked wrong", value: reason }, { label: "Products kept", value: String(await d.product.count()) }],
    onApprove: "Resume the sync with the new data (only do this after checking the site looks right).",
    onReject: "Stay frozen. Existing product data stays in use.",
    safeDefault: "reject",
    dedupeKey: `greenbook_freeze:${new Date().toISOString().slice(0, 10)}`,
  });
}

/** Nightly: walks the full product list (resumable) with health checks, then details and leaflets. */
export async function greenbookSync(d: Db, model: ModelClient | null, log: Logger, minutes = 25, maxPages = Infinity): Promise<Record<string, number>> {
  const run = await Run.start<ListCheckpoint>(d, "greenbook", { start: 0, total: null, passStartedAt: null }, log);
  const timeUp = deadline(minutes);
  try {
    const frozen = await getState<Frozen>(d, "greenbook-frozen", null);
    if (frozen) {
      run.inc("frozen");
      await run.finish("ok");
      return run.counts;
    }
    if (!run.checkpoint.passStartedAt) await run.save({ passStartedAt: new Date().toISOString(), start: 0 });
    const known = await d.product.count();
    let pages = 0;
    while (!timeUp() && pages < maxPages) {
      let page = await fetchGreenbookPage(run.checkpoint.start, PAGE_SIZE);
      let anomaly = pageAnomaly(page, run.checkpoint.start, known, page.data.filter((r) => typeof r.product_id !== "number").length);
      if (anomaly) {
        run.inc("anomalies");
        page = await fallbackPage(run.checkpoint.start);
        anomaly = pageAnomaly(page, run.checkpoint.start, known, page.data.filter((r) => typeof r.product_id !== "number").length);
        if (anomaly) {
          await agentRun(d, "greenbook-health", "greenbook-sync", { start: run.checkpoint.start, known, recordsTotal: page.recordsTotal }, async () => {
            await freeze(d, anomaly!, log);
            return { decision: "freeze", reason: anomaly!, outcome: "frozen and emailed" };
          });
          run.inc("frozen");
          await run.finish("partial", anomaly);
          return run.counts;
        }
        run.inc("fallback_used");
      }
      run.inc("pages");
      const { smpcChanged } = await upsertRows(d, page.data, run);
      if (smpcChanged.length) await resetLeaflets(d, smpcChanged, run);
      const next = run.checkpoint.start + page.data.length;
      await run.save({ start: next, total: page.recordsTotal });
      pages++;
      if (!page.data.length || next >= page.recordsTotal) {
        run.inc("listComplete");
        await run.save({ start: 0, passStartedAt: null });
        break;
      }
    }
    const listDone = run.counts.listComplete === 1;
    // New products or changed leaflets switch the backfill back on.
    if ((run.counts.created ?? 0) > 0 || (run.counts.leaflet_reset ?? 0) > 0) await setState(d, "greenbook-backfill-complete", false);
    if (listDone && !timeUp()) await detailsAndLeaflets(d, model, run, timeUp);
    await run.finish(listDone ? "ok" : "partial");
  } catch (e) {
    await run.finish("partial", e);
    throw e;
  }
  return run.counts;
}

/** Leaflet agent: a product's leaflet link changed, so its text, explanations and voice notes are refreshed. */
async function resetLeaflets(d: Db, productIds: number[], run: { inc(k: string, n?: number): void }): Promise<void> {
  for (const id of productIds) {
    await clearExplanations(d, id);
    await d.leafletText.deleteMany({ where: { productId: id } });
    run.inc("leaflet_reset");
  }
}

export async function clearExplanations(d: Db, productId: number): Promise<number> {
  const rows = await d.explainCache.findMany({ where: { productId }, select: { id: true, audioPath: true } });
  for (const r of rows) if (r.audioPath) await blobs().remove("voice", r.audioPath).catch(() => undefined);
  await d.explainCache.deleteMany({ where: { productId } });
  return rows.length;
}

/** Hourly backfill. Switches itself off once there is nothing left to fetch. */
export async function greenbookBackfill(d: Db, model: ModelClient | null, log: Logger, minutes = 20): Promise<Record<string, number>> {
  if (await getState<boolean>(d, "greenbook-backfill-complete", false)) return { skipped_complete: 1 };
  const run = await Run.start<Record<string, never>>(d, "greenbook-backfill", {}, log, false);
  const timeUp = deadline(minutes);
  try {
    const remaining = await detailsAndLeaflets(d, model, run, timeUp);
    if (remaining === 0) {
      await setState(d, "greenbook-backfill-complete", true);
      run.inc("backfill_complete");
      log("greenbook backfill complete; switching off until new products arrive");
    }
    await run.finish("ok");
  } catch (e) {
    await run.finish("failed", e);
    throw e;
  }
  return run.counts;
}

/** Leaflet quality: English, long enough, has a dosing section. */
export function leafletQuality(text: string | null): { english: boolean; length: number; hasDosing: boolean; ok: boolean } {
  const t = text ?? "";
  const words = t.toLowerCase().match(/[a-z]+/g) ?? [];
  const common = new Set(["the", "and", "of", "to", "in", "is", "for", "with", "be", "or", "not", "this", "you", "your", "may", "should", "take", "tablet", "dose"]);
  const share = words.length ? words.filter((w) => common.has(w)).length / words.length : 0;
  const english = share > 0.08;
  const hasDosing = /posology|dosage|how to (take|use)|method of administration|directions for use|recommended dose/i.test(t);
  const ok = english && t.length >= 300 && hasDosing;
  return { english, length: t.length, hasDosing, ok };
}

/** Returns how much work is left (0 means the backfill is complete). */
async function detailsAndLeaflets(d: Db, model: ModelClient | null, run: Run<object>, timeUp: () => boolean, maxVision = 15): Promise<number> {
  let vision = 0;
  while (!timeUp()) {
    const batch = await d.product.findMany({ where: { smpcUrl: { not: null }, leaflet: { is: null } }, select: { id: true, smpcUrl: true }, orderBy: { id: "asc" }, take: 20 });
    if (!batch.length) break;
    for (const p of batch) {
      if (timeUp()) break;
      const useModel = vision < maxVision ? model : null;
      let r = await fetchLeafletText(p.smpcUrl!, useModel);
      if (r.method === "vision") vision++;
      let q = leafletQuality(r.text);
      // Leaflet agent: a poor text extraction is retried with vision OCR once.
      if (r.status === "ok" && !q.ok && r.method === "pdf-text" && useModel && vision < maxVision) {
        const again = await fetchLeafletText(p.smpcUrl!, useModel, { forceVision: true });
        vision++;
        const q2 = leafletQuality(again.text);
        run.inc("leaflet_retried");
        if (q2.ok) {
          r = again;
          q = q2;
        }
      }
      let blobPath: string | null = null;
      if (r.pdf) {
        blobPath = `smpc/${p.id}.pdf`;
        await blobs().put("leaflets", blobPath, r.pdf, "application/pdf").catch(() => (blobPath = null));
      }
      const status = r.status === "ok" && !q.ok ? "poor" : r.status;
      try {
        await d.leafletText.create({
          data: { productId: p.id, sourceUrl: p.smpcUrl!, blobPath, text: r.text, method: r.method, status, pages: r.pages, chars: r.text?.length ?? 0, error: r.error ?? null, quality: JSON.stringify(q), textHash: r.text ? sha256(r.text) : null },
        });
      } catch (err) {
        if (!String(err).includes("Unique constraint")) throw err;
        run.inc("leaflet_overlap");
        continue;
      }
      run.inc(`leaflet_${status}`);
      if (r.method === "vision") run.inc("leaflet_vision");
    }
    await run.save();
  }
  const stale = new Date(Date.now() - 60 * 86400_000);
  while (!timeUp()) {
    const batch = await d.product.findMany({ where: { OR: [{ detailFetchedAt: null }, { detailFetchedAt: { lt: stale } }] }, select: { id: true, greenbookId: true, smpcUrl: true }, orderBy: { id: "asc" }, take: 25 });
    if (!batch.length) break;
    for (const p of batch) {
      if (timeUp()) break;
      try {
        const det = await fetchGreenbookDetail(p.greenbookId);
        await d.product.update({ where: { id: p.id }, data: { manufacturer: det.manufacturer, country: det.country, smpcUrl: p.smpcUrl ?? det.smpcUrl, detailFetchedAt: new Date() } });
        run.inc("details");
      } catch (e) {
        await d.product.update({ where: { id: p.id }, data: { detailFetchedAt: new Date() } });
        run.inc("detail_errors");
        if (String(e).includes("HTTP 5")) break;
      }
    }
    await run.save();
  }
  const leftLeaflets = await d.product.count({ where: { smpcUrl: { not: null }, leaflet: { is: null } } });
  const leftDetails = await d.product.count({ where: { OR: [{ detailFetchedAt: null }, { detailFetchedAt: { lt: stale } }] } });
  return leftLeaflets + leftDetails;
}
