import type { Db } from "../../../api/src/lib/db.js";
import type { ModelClient } from "../../../api/src/lib/model.js";
import { extractAlert, fallbackExtraction } from "../../../api/src/lib/alerts.js";
import { htmlToText } from "../../../api/src/lib/http.js";
import { js } from "../../../api/src/lib/json.js";

// WHO Medical Product Alerts, polled daily as a second source. Stored with source "who" and
// approved straight away, because a WHO alert can only ever give an amber reason in a check (matched
// by name and batch); it never creates a recall match or a red verdict. NAFDAC stays the only
// source of red.

export const WHO_LIST = "https://www.who.int/teams/regulation-prequalification/incidents-and-SF/full-list-of-who-medical-product-alerts";
const BASE = "https://www.who.int";
const UA = "Kabinet alerts checker (+https://github.com/Ramseyxlil/kabinet)";

export type Fetcher = (url: string) => Promise<string>;
const fetchText: Fetcher = async (url) => {
  const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`${url} ${r.status}`);
  return r.text();
};

/** Alert links on the WHO list, with the date in their path (dd-mm-yyyy). */
export function parseWhoList(html: string): { url: string; publishedAt: Date }[] {
  const seen = new Set<string>();
  const out: { url: string; publishedAt: Date }[] = [];
  for (const m of html.matchAll(/href="(\/news\/item\/(\d{2})-(\d{2})-(\d{4})-medical-product-alert[^"]*)"/g)) {
    const url = BASE + m[1]!;
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({ url, publishedAt: new Date(Date.UTC(Number(m[4]), Number(m[3]) - 1, Number(m[2]))) });
  }
  return out;
}

export async function whoPoll(d: Db, model: ModelClient, opts: { fetcher?: Fetcher; months?: number; max?: number } = {}): Promise<{ listed: number; added: number }> {
  const get = opts.fetcher ?? fetchText;
  const since = new Date(Date.now() - (opts.months ?? 24) * 30 * 86_400_000);
  const items = parseWhoList(await get(WHO_LIST)).filter((i) => i.publishedAt >= since);
  let added = 0;
  for (const item of items.slice(0, opts.max ?? 30)) {
    if (await d.alert.findUnique({ where: { sourceUrl: item.url } })) continue;
    const html = await get(item.url);
    const title = (html.match(/<title>([^<]+)<\/title>/i)?.[1] ?? item.url.split("/").pop()!).replace(/\s*\|\s*WHO.*$/i, "").trim();
    const bodyText = htmlToText(html).slice(0, 60_000);
    let data;
    try {
      data = (await extractAlert(model, { wpId: 0, sourceUrl: item.url, title, publishedAt: item.publishedAt, bodyText })).data;
    } catch (e) {
      data = fallbackExtraction(String(e));
    }
    await d.alert.create({
      data: {
        sourceUrl: item.url,
        title: title.slice(0, 600),
        publishedAt: item.publishedAt,
        bodyText,
        extracted: js(data),
        products: js(data.products.map((p) => ({ name: p.name, batches: p.batches, manufacturer: p.manufacturer }))),
        nrns: "[]",
        batches: js(data.products.flatMap((p) => p.batches)),
        manufacturers: js(data.products.map((p) => p.manufacturer).filter(Boolean)),
        alertType: data.alertType,
        isMedicine: data.isMedicine,
        productCategory: data.productCategory ?? (data.isMedicine ? "medicine" : "other"),
        concernsNigeria: data.concernsNigeria,
        source: "who",
        status: "approved",
        triageDecision: "who_amber_only",
        triageReason: "WHO alert: matched by name and batch in checks, always amber unless NAFDAC confirms.",
      },
    });
    added++;
  }
  return { listed: items.length, added };
}
