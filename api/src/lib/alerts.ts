import { decodeEntities, htmlToText, politeFetch } from "./http.js";
import { normalizeNrn } from "./nrn.js";
import type { ModelClient, Usage } from "./model.js";

/** NAFDAC_BASE points the alerts poll at the fake NAFDAC site in the local dev stack. */
export const NAFDAC_BASE = process.env.NAFDAC_BASE || "https://nafdac.gov.ng";
export const ALERTS_CATEGORY_ID = 29; // "Recalls and Safety Alerts"

export type WpPost = { id: number; date: string; modified?: string; link: string; title: { rendered: string }; content: { rendered: string } };
export type AlertSource = { wpId: number; sourceUrl: string; title: string; publishedAt: Date; bodyText: string };

export function postToAlert(p: WpPost): AlertSource {
  return {
    wpId: p.id,
    sourceUrl: p.link,
    title: decodeEntities(p.title.rendered).replace(/�/g, "-").replace(/\s+/g, " ").trim(),
    // WordPress dates are site-local (Africa/Lagos, UTC+1).
    publishedAt: new Date(`${p.date}+01:00`),
    bodyText: htmlToText(p.content.rendered).slice(0, 60_000),
  };
}

/** One page of alert posts, newest first. `after` limits to posts published after that date. */
export async function fetchAlertPage(page: number, perPage = 50, after?: Date, modifiedAfter?: Date): Promise<{ posts: WpPost[]; totalPages: number }> {
  const q = new URLSearchParams({
    categories: String(ALERTS_CATEGORY_ID),
    per_page: String(perPage),
    page: String(page),
    orderby: "date",
    order: "desc",
    _fields: "id,date,modified,link,title,content",
  });
  if (after) q.set("after", after.toISOString().slice(0, 19));
  if (modifiedAfter) {
    q.set("modified_after", modifiedAfter.toISOString().slice(0, 19));
    q.set("orderby", "modified");
  }
  const res = await politeFetch(`${NAFDAC_BASE}/wp-json/wp/v2/posts?${q}`, { headers: { Accept: "application/json" } });
  if (res.status === 400 && page > 1) return { posts: [], totalPages: page - 1 };
  if (!res.ok) throw new Error(`NAFDAC alerts HTTP ${res.status}`);
  return { posts: (await res.json()) as WpPost[], totalPages: Number(res.headers.get("x-wp-totalpages") ?? 1) };
}

export const ALERT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["products", "alertType", "isMedicine", "productCategory", "concernsNigeria", "reason", "confidence"],
  properties: {
    products: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "nrn", "batches", "manufacturer"],
        properties: {
          name: { type: "string" },
          nrn: { type: ["string", "null"] },
          batches: { type: "array", items: { type: "string" } },
          manufacturer: { type: ["string", "null"] },
        },
      },
    },
    alertType: { type: "string", enum: ["counterfeit", "recall", "unregistered", "substandard", "other"] },
    isMedicine: { type: "boolean", description: "True for medicines, vaccines, medical devices, test kits and other health products. False for food, drinks, cosmetics, soaps, toothpaste, chemicals." },
    productCategory: { type: "string", enum: ["medicine", "food", "infant_formula", "cosmetic", "herbal", "other"], description: "What kind of product the notice is about. infant_formula for baby milk and baby food; herbal for herbal and traditional remedies; medicine also covers vaccines, devices and test kits." },
    concernsNigeria: { type: "boolean", description: "True if the product is or may be sold in Nigeria. False if NAFDAC only relays a foreign recall for a product not registered or marketed in Nigeria." },
    reason: { type: "string", description: "One short sentence on why, taken from the alert." },
    confidence: { type: "number", description: "0 to 1: how sure you are that every NAFDAC number and batch above was copied exactly from the notice." },
  },
};

export type AlertExtraction = {
  products: { name: string; nrn: string | null; batches: string[]; manufacturer: string | null }[];
  alertType: "counterfeit" | "recall" | "unregistered" | "substandard" | "other";
  isMedicine: boolean;
  productCategory?: ProductCategory;
  concernsNigeria: boolean;
  reason: string;
  confidence?: number;
};

const ALERT_SYSTEM = `You extract facts from NAFDAC (Nigeria) public alert notices.
Copy product names, NAFDAC registration numbers (NRN, e.g. A4-1234 or 04-5678), batch or lot numbers and manufacturers exactly as written.
If a value is not written, use null or an empty list. Do not invent numbers.
Set isMedicine and concernsNigeria exactly as the notice supports.`;

export async function extractAlert(model: ModelClient, a: AlertSource): Promise<{ data: AlertExtraction; usage: Usage }> {
  const r = await model.json<AlertExtraction>({
    system: ALERT_SYSTEM,
    parts: [{ type: "text", text: `Title: ${a.title}\nPublished: ${a.publishedAt.toISOString().slice(0, 10)}\n\n${a.bodyText.slice(0, 20_000)}` }],
    schemaName: "nafdac_alert",
    schema: ALERT_SCHEMA,
    maxTokens: 6000,
  });
  return r;
}

/** NRNs found directly in the alert text. Added to the model's list so none are lost. */
export function nrnsInText(text: string): string[] {
  const out = new Set<string>();
  const re = /(?:NAFDAC\s*(?:REG(?:ISTRATION)?\.?\s*)?(?:NO|NUMBER|NRN)\.?\s*:?\s*|NRN\s*:?\s*)([A-Z]{0,2}\d{1,2}(?:\s*[-–/]\s*|\s+)\d{3,7})/gi;
  for (const m of text.matchAll(re)) {
    const n = normalizeNrn(m[1]);
    if (n) out.add(n);
  }
  return [...out];
}

/** Used when extraction fails: keeps the alert for human review with nothing guessed. */
export function fallbackExtraction(reason: string): AlertExtraction {
  return { products: [], alertType: "other", isMedicine: true, concernsNigeria: true, reason: `Automatic extraction failed (${reason.slice(0, 120)}). Review by hand.` };
}

/** Products in the home that NAFDAC alerts can be about, besides medicines (matched to Home products). */
export const HOME_CATEGORIES = ["food", "infant_formula", "cosmetic", "herbal"] as const;
export type ProductCategory = "medicine" | (typeof HOME_CATEGORIES)[number] | "other";

/** Decides the initial status. Nothing is ever auto-approved. */
export function initialStatus(x: AlertExtraction): { status: "pending_review" | "skipped"; skipReason: string | null } {
  // Food, infant formula, cosmetics and herbal products are kept for review: they match Home products.
  const home = (HOME_CATEGORIES as readonly string[]).includes(x.productCategory ?? "");
  if (!x.isMedicine && !home) return { status: "skipped", skipReason: `Not a medicine or home product: ${x.reason}` };
  if (!x.concernsNigeria) return { status: "skipped", skipReason: `Foreign only: ${x.reason}` };
  return { status: "pending_review", skipReason: null };
}

/** One alert post fetched live from NAFDAC's site (for CORE's independent re-read). */
export async function fetchPost(wpId: number): Promise<AlertSource> {
  const r = await politeFetch(`${NAFDAC_BASE}/wp-json/wp/v2/posts/${wpId}`);
  if (!r.ok) throw new Error(`NAFDAC page ${wpId}: HTTP ${r.status}`);
  return postToAlert((await r.json()) as WpPost);
}
