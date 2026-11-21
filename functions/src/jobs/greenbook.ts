import type { Db } from "../../../api/src/lib/db.js";
import { blobs } from "../../../api/src/lib/blob.js";
import { fetchGreenbookDetail, fetchGreenbookPage, mapGreenbookRow, type GreenbookRow } from "../../../api/src/lib/greenbook.js";
import { fetchLeafletText } from "../../../api/src/lib/leaflet.js";
import type { ModelClient } from "../../../api/src/lib/model.js";
import { deadline, Run, type Logger } from "./syncRun.js";

export const PAGE_SIZE = 100;

type ListCheckpoint = { start: number; total: number | null; passStartedAt: string | null };

/** Upserts one page of Greenbook rows. Unchanged rows only get lastSeenAt bumped. */
export async function upsertRows(d: Db, rows: GreenbookRow[], run: { inc(k: string, n?: number): void }): Promise<void> {
  // The list can repeat a product within a page (one row per joined record). Keep the last copy.
  const mapped = [...new Map(rows.map((r) => [r.product_id, mapGreenbookRow(r)])).values()];
  const existing = await d.product.findMany({ where: { greenbookId: { in: mapped.map((m) => m.greenbookId) } }, select: { id: true, greenbookId: true, contentHash: true } });
  const byGb = new Map(existing.map((e) => [e.greenbookId, e]));
  const unchanged: number[] = [];
  for (const m of mapped) {
    const e = byGb.get(m.greenbookId);
    if (!e) {
      try {
        await d.product.create({ data: m });
        run.inc("created");
      } catch (err) {
        // Created by an overlapping run: update instead.
        if (!String(err).includes("Unique constraint")) throw err;
        await d.product.update({ where: { greenbookId: m.greenbookId }, data: { ...m, lastSeenAt: new Date() } });
        run.inc("updated");
      }
    } else if (e.contentHash !== m.contentHash) {
      await d.product.update({ where: { id: e.id }, data: { ...m, lastSeenAt: new Date() } });
      run.inc("updated");
    } else unchanged.push(e.id);
  }
  if (unchanged.length) {
    await d.product.updateMany({ where: { id: { in: unchanged } }, data: { lastSeenAt: new Date() } });
    run.inc("unchanged", unchanged.length);
  }
}

/** Nightly: walks the full product list (resumable), then spends the rest of the budget on details and leaflets. */
export async function greenbookSync(d: Db, model: ModelClient | null, log: Logger, minutes = 25, maxPages = Infinity): Promise<Record<string, number>> {
  const run = await Run.start<ListCheckpoint>(d, "greenbook", { start: 0, total: null, passStartedAt: null }, log);
  const timeUp = deadline(minutes);
  try {
    if (!run.checkpoint.passStartedAt) await run.save({ passStartedAt: new Date().toISOString(), start: 0 });
    let pages = 0;
    while (!timeUp() && pages < maxPages) {
      const page = await fetchGreenbookPage(run.checkpoint.start, PAGE_SIZE);
      run.inc("pages");
      await upsertRows(d, page.data, run);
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
    if (listDone && !timeUp()) await detailsAndLeaflets(d, model, run, timeUp);
    await run.finish(listDone ? "ok" : "partial");
  } catch (e) {
    await run.finish("partial", e);
    throw e;
  }
  return run.counts;
}

/** Hourly backfill: product detail pages (manufacturer) and SmPC/leaflet text, a slice at a time. */
export async function greenbookBackfill(d: Db, model: ModelClient | null, log: Logger, minutes = 20): Promise<Record<string, number>> {
  const run = await Run.start<Record<string, never>>(d, "greenbook-backfill", {}, log, false);
  const timeUp = deadline(minutes);
  try {
    await detailsAndLeaflets(d, model, run, timeUp);
    await run.finish("ok");
  } catch (e) {
    await run.finish("failed", e);
    throw e;
  }
  return run.counts;
}

async function detailsAndLeaflets(d: Db, model: ModelClient | null, run: Run<object>, timeUp: () => boolean, maxVision = 15): Promise<void> {
  // Leaflets first: they feed explanations and the age and pregnancy rules.
  let vision = 0;
  while (!timeUp()) {
    const batch = await d.product.findMany({ where: { smpcUrl: { not: null }, leaflet: { is: null } }, select: { id: true, smpcUrl: true }, orderBy: { id: "asc" }, take: 20 });
    if (!batch.length) break;
    for (const p of batch) {
      if (timeUp()) break;
      const useModel = vision < maxVision ? model : null;
      const r = await fetchLeafletText(p.smpcUrl!, useModel);
      if (r.method === "vision") vision++;
      let blobPath: string | null = null;
      if (r.pdf) {
        blobPath = `smpc/${p.id}.pdf`;
        await blobs().put("leaflets", blobPath, r.pdf, "application/pdf").catch(() => (blobPath = null));
      }
      try {
        await d.leafletText.create({
          data: { productId: p.id, sourceUrl: p.smpcUrl!, blobPath, text: r.text, method: r.method, status: r.status, pages: r.pages, chars: r.text?.length ?? 0, error: r.error ?? null },
        });
      } catch (err) {
        // Another job (nightly sync or hourly backfill) stored this leaflet first.
        if (!String(err).includes("Unique constraint")) throw err;
        run.inc("leaflet_overlap");
        continue;
      }
      run.inc(`leaflet_${r.status}`);
      if (r.method === "vision") run.inc("leaflet_vision");
    }
    await run.save();
  }
  // Then detail pages for manufacturer names, oldest first, refreshed every 60 days.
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
}
