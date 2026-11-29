import { sha256 } from "./crypto.js";
import { decodeEntities, htmlToText, politeFetch } from "./http.js";
import { nameSimilarity, normalizeName, normalizeNrn, strengthTokens } from "./nrn.js";
import { splitIngredients } from "../rules/ingredients.js";
import type { Db } from "./db.js";

/** GREENBOOK_BASE points the scraper at the fake Greenbook in the local dev stack. */
export const GREENBOOK_BASE = process.env.GREENBOOK_BASE || "https://greenbook.nafdac.gov.ng";

/** One row from the Greenbook DataTables JSON endpoint. Only the fields we use are typed. */
export type GreenbookRow = {
  product_id: number;
  product_name: string;
  NAFDAC: string;
  strength?: string | null;
  ingredient_name?: string | null;
  composition?: string | null;
  form_name?: string | null;
  route_name?: string | null;
  pack_size?: string | null;
  applicant_name?: string | null;
  category_name?: string | null;
  status?: string | null;
  approval_date?: string | null;
  expiry_date?: string | null;
  atc?: string | null;
  smpc?: string | null;
};

export type ProductInput = {
  greenbookId: number;
  nrn: string;
  nrnRaw: string;
  name: string;
  nameNorm: string;
  genericName: string | null;
  ingredients: string;
  strength: string | null;
  form: string | null;
  route: string | null;
  packSize: string | null;
  applicant: string | null;
  category: string | null;
  status: string | null;
  approvalDate: Date | null;
  expiryDate: Date | null;
  atc: string | null;
  smpcUrl: string | null;
  detailUrl: string;
  raw: string;
  contentHash: string;
};

const clean = (s: string | null | undefined): string | null => {
  if (s === null || s === undefined) return null;
  const t = decodeEntities(String(s)).replace(/[#*]+/g, "").replace(/\s+/g, " ").trim();
  return !t || /^(na|n\/a|null)$/i.test(t) ? null : t;
};

const date = (s: string | null | undefined): Date | null => {
  if (!s || !/^\d{4}-\d{2}-\d{2}/.test(s)) return null;
  const d = new Date(`${s.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
};

export function mapGreenbookRow(row: GreenbookRow): ProductInput {
  const nrnRaw = String(row.NAFDAC ?? "").trim();
  const name = clean(row.product_name) ?? `Product ${row.product_id}`;
  const smpc = clean(row.smpc);
  const fields = {
    greenbookId: row.product_id,
    nrn: normalizeNrn(nrnRaw) ?? nrnRaw.toUpperCase().replace(/\s+/g, ""),
    nrnRaw,
    name,
    nameNorm: normalizeName(name).slice(0, 300),
    genericName: clean(row.ingredient_name),
    ingredients: JSON.stringify(splitIngredients(row.ingredient_name ?? "")),
    strength: clean(row.strength),
    form: clean(row.form_name),
    route: clean(row.route_name),
    packSize: clean(row.pack_size),
    applicant: clean(row.applicant_name),
    category: clean(row.category_name),
    status: clean(row.status),
    approvalDate: date(row.approval_date),
    expiryDate: date(row.expiry_date),
    atc: clean(row.atc),
    smpcUrl: smpc && /^https?:\/\//.test(smpc) ? smpc : null,
    detailUrl: `${GREENBOOK_BASE}/products/details/${row.product_id}`,
  };
  const contentHash = sha256(JSON.stringify(fields));
  return { ...fields, raw: JSON.stringify(row), contentHash };
}

export type GreenbookPage = { recordsTotal: number; data: GreenbookRow[] };

/** Fetches one page of the Greenbook product list (server-side DataTables JSON). */
export async function fetchGreenbookPage(start: number, length: number): Promise<GreenbookPage> {
  const q = new URLSearchParams({
    draw: "1",
    start: String(start),
    length: String(length),
    "order[0][column]": "0",
    "order[0][dir]": "asc",
    "columns[0][data]": "product_id",
    "columns[0][name]": "product_id",
    "search[value]": "",
  });
  const res = await politeFetch(`${GREENBOOK_BASE}/?${q}`, { headers: { "X-Requested-With": "XMLHttpRequest", Accept: "application/json" } });
  if (!res.ok) throw new Error(`Greenbook list HTTP ${res.status}`);
  const body = (await res.json()) as GreenbookPage;
  if (!Array.isArray(body.data)) throw new Error("Greenbook list: unexpected shape");
  return body;
}

export type GreenbookDetail = { manufacturer: string | null; country: string | null; marketingCategory: string | null; smpcUrl: string | null };

/** Parses the product detail page for fields the list endpoint does not carry. */
export function parseGreenbookDetail(html: string): GreenbookDetail {
  const text = htmlToText(html);
  const after = (label: string) => {
    const m = text.match(new RegExp(`${label}\\s*\\n\\s*([^\\n|]+)`, "i"));
    return m ? clean(m[1]) : null;
  };
  const smpc = html.match(/href="(https?:\/\/[^"]+smpc[^"]+)"/i)?.[1] ?? null;
  return {
    manufacturer: after("Manufacturer Name"),
    country: after("Manufacturer Country"),
    marketingCategory: after("Marketing Category"),
    smpcUrl: smpc ? decodeEntities(smpc) : null,
  };
}

export async function fetchGreenbookDetail(greenbookId: number): Promise<GreenbookDetail> {
  const res = await politeFetch(`${GREENBOOK_BASE}/products/details/${greenbookId}`);
  if (!res.ok) throw new Error(`Greenbook detail HTTP ${res.status}`);
  return parseGreenbookDetail(await res.text());
}

export type LookupResult = {
  product: Awaited<ReturnType<Db["product"]["findFirst"]>>;
  matchedBy: "nrn" | "name" | null;
};

/** Exact NRN first. If there is no NRN, fuzzy name plus strength. */
export async function lookupProduct(d: Db, q: { nrn?: string | null; name?: string | null; strength?: string | null }): Promise<LookupResult> {
  const nrn = normalizeNrn(q.nrn);
  if (nrn) {
    const rows = await d.product.findMany({ where: { nrn }, take: 20 });
    if (rows.length) {
      const best = rows.sort((a, b) => nameSimilarity(b.name, q.name ?? "") - nameSimilarity(a.name, q.name ?? ""))[0]!;
      return { product: best, matchedBy: "nrn" };
    }
    return { product: null, matchedBy: null };
  }
  const norm = normalizeName(q.name);
  const firstWord = norm.split(" ")[0];
  if (!firstWord || firstWord.length < 3) return { product: null, matchedBy: null };
  const candidates = await d.product.findMany({ where: { nameNorm: { startsWith: firstWord } }, take: 200 });
  const wanted = strengthTokens(q.strength);
  let best: (typeof candidates)[number] | null = null;
  let bestScore = 0;
  for (const c of candidates) {
    const sim = nameSimilarity(c.name, q.name ?? "");
    const have = strengthTokens(c.strength);
    const strengthOk = !wanted.length || wanted.every((t) => have.includes(t));
    const score = sim + (strengthOk ? 0.1 : -0.3);
    if (sim >= 0.8 && score > bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return { product: best, matchedBy: best ? "name" : null };
}
