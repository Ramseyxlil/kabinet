import type { Db } from "../../../api/src/lib/db.js";
import { extractAlert, fallbackExtraction, fetchAlertPage, initialStatus, nrnsInText, postToAlert, type AlertExtraction } from "../../../api/src/lib/alerts.js";
import { normalizeBatch, normalizeNrn } from "../../../api/src/lib/nrn.js";
import type { ModelClient } from "../../../api/src/lib/model.js";
import { runAlertMatch } from "../../../api/src/lib/match.js";
import { deadline, Run, type Logger } from "./syncRun.js";

export const BACKFILL_MONTHS = 24;

/** Turns the model extraction plus regex NRNs into the reviewable fields. */
export function reviewFields(x: AlertExtraction, bodyText: string) {
  const nrns = new Set<string>();
  for (const p of x.products) {
    const n = normalizeNrn(p.nrn);
    if (n) nrns.add(n);
  }
  for (const n of nrnsInText(bodyText)) nrns.add(n);
  const batches = new Set<string>();
  for (const p of x.products) for (const b of p.batches) {
    const nb = normalizeBatch(b);
    if (nb) batches.add(nb);
  }
  const manufacturers = [...new Set(x.products.map((p) => p.manufacturer).filter((m): m is string => !!m))];
  return { nrns: [...nrns], batches: [...batches], manufacturers };
}

/** Every 3 hours. First run backfills 24 months. Nothing affects users until approved in admin. */
export async function alertsPoll(d: Db, model: ModelClient, log: Logger, minutes = 20, maxPosts = Infinity): Promise<Record<string, number>> {
  const run = await Run.start<{ backfilled: boolean }>(d, "alerts", { backfilled: false }, log, false);
  const timeUp = deadline(minutes);
  try {
    // Until one run has walked the full 24 months to the end, keep backfilling. After that, poll recent posts only.
    const done = await d.syncRun.findFirst({ where: { kind: "alerts", status: "ok", checkpoint: { contains: '"backfilled":true' } }, select: { id: true } });
    const newest = await d.alert.findFirst({ orderBy: { publishedAt: "desc" }, select: { publishedAt: true } });
    const cutoff = new Date(Date.now() - BACKFILL_MONTHS * 30.5 * 86400_000);
    const after = done && newest ? new Date(newest.publishedAt.getTime() - 3 * 86400_000) : cutoff;
    let page = 1;
    let processed = 0;
    let complete = false;
    while (!timeUp() && processed < maxPosts) {
      const { posts, totalPages } = await fetchAlertPage(page, 50, after);
      run.inc("pages");
      if (!posts.length) {
        complete = true;
        break;
      }
      for (const post of posts) {
        if (timeUp() || processed >= maxPosts) break;
        const a = postToAlert(post);
        if (a.publishedAt < cutoff) continue;
        if (await d.alert.findUnique({ where: { sourceUrl: a.sourceUrl }, select: { id: true } })) {
          run.inc("seen");
          continue;
        }
        let data: AlertExtraction;
        try {
          data = (await extractAlert(model, a)).data;
        } catch (e) {
          data = fallbackExtraction(String(e));
          run.inc("extract_failed");
        }
        const f = reviewFields(data, a.bodyText);
        const st = initialStatus(data);
        await d.alert.create({
          data: {
            sourceUrl: a.sourceUrl,
            wpId: a.wpId,
            title: a.title.slice(0, 600),
            publishedAt: a.publishedAt,
            bodyText: a.bodyText,
            extracted: JSON.stringify(data),
            products: JSON.stringify(data.products),
            nrns: JSON.stringify(f.nrns),
            batches: JSON.stringify(f.batches),
            manufacturers: JSON.stringify(f.manufacturers),
            alertType: data.alertType,
            isMedicine: data.isMedicine,
            concernsNigeria: data.concernsNigeria,
            status: st.status,
            skipReason: st.skipReason,
          },
        });
        processed++;
        run.inc(st.status === "skipped" ? "skipped" : "pending_review");
      }
      await run.save();
      if (page >= totalPages) {
        complete = true;
        break;
      }
      page++;
    }
    if (complete) await run.save({ backfilled: true });
    await run.finish(complete ? "ok" : "partial");
  } catch (e) {
    await run.finish("failed", e);
    throw e;
  }
  return run.counts;
}

export async function alertMatch(d: Db, log: Logger): Promise<Record<string, number>> {
  const run = await Run.start<Record<string, never>>(d, "alert-match", {}, log, false);
  try {
    const r = await runAlertMatch(d);
    run.inc("alerts", r.alerts);
    run.inc("newMatches", r.newMatches);
    await run.finish("ok");
  } catch (e) {
    await run.finish("failed", e);
    throw e;
  }
  return run.counts;
}
