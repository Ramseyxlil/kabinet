// Maker-checker: an agent's work is approved by a second, independent read instead of the owner.
// For alerts, SCOUT (the maker) extracts the fields; CORE (the checker) re-reads the live NAFDAC
// page on its own and extracts them again. If both agree on every field, the alert goes out. If
// not, CORE retries once from the live page; only a conflict that survives the retry reaches the
// owner, naming the exact field. The same pattern runs for SHIELD, ECHO and LEDGER (see workers.ts
// and docs/AUTONOMY.md).
import { normalizeBatch, normalizeNrn } from "../lib/nrn.js";
import type { AlertExtraction } from "../lib/alerts.js";
import { realBatches, type Unclear } from "../lib/alertActions.js";

export type AlertFields = { type: string; names: string[]; nrns: string[]; batches: string[] };

export function fieldsOf(x: Pick<AlertExtraction, "alertType" | "products">): AlertFields {
  const products = x.products ?? [];
  return {
    type: x.alertType,
    names: products.map((p) => p.name).filter(Boolean),
    nrns: [...new Set(products.map((p) => normalizeNrn(p.nrn)).filter((n): n is string => !!n))].sort(),
    batches: [...new Set(realBatches(products.flatMap((p) => p.batches ?? [])).map((b) => normalizeBatch(b)).filter((b): b is string => !!b))].sort(),
  };
}

const tokens = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 1));
function sameName(a: string, b: string): boolean {
  // "Mabthera 500 mg/50 mL" and "Mabthera 500mg/50ml" are the same name.
  const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (flat(a) === flat(b) || (flat(a).length >= 6 && flat(b).length >= 6 && (flat(a).includes(flat(b)) || flat(b).includes(flat(a))))) return true;
  const x = tokens(a);
  const y = tokens(b);
  if (!x.size || !y.size) return false;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / Math.min(x.size, y.size) >= 0.6;
}

/** Every field where the two reads disagree. Types counterfeit and falsified count as the same. */
export function compareFields(maker: AlertFields, checker: AlertFields): Unclear[] {
  const out: Unclear[] = [];
  // Unregistered, counterfeit and falsified all mean "not a genuine registered product" here.
  const t = (s: string) => (["falsified", "unregistered"].includes(s) ? "counterfeit" : s);
  if (t(maker.type) !== t(checker.type)) out.push({ field: "Alert type", value: `${maker.type} / ${checker.type}`, why: "SCOUT and CORE read a different type" });
  for (const n of maker.names) if (!checker.names.some((c) => sameName(n, c))) out.push({ field: "Product name", value: n, why: "CORE's read of the page does not name this product" });
  for (const n of checker.names) if (!maker.names.some((m) => sameName(n, m))) out.push({ field: "Product name", value: n, why: "CORE read a product SCOUT missed" });
  const diff = (field: string, a: string[], b: string[]) => {
    for (const v of a) if (!b.includes(v)) out.push({ field, value: v, why: "Only SCOUT read this" });
    for (const v of b) if (!a.includes(v)) out.push({ field, value: v, why: "Only CORE read this" });
  };
  diff("NAFDAC number", maker.nrns, checker.nrns);
  diff("Batch", maker.batches, checker.batches);
  return out;
}

export type Reread = () => Promise<Pick<AlertExtraction, "alertType" | "products">>;

/**
 * CORE's independent read. If it disagrees with SCOUT's stored read, both are taken again from the
 * live page (SCOUT's stored read may be older or cut short) and compared once more. Only a conflict
 * that survives that comes to the owner. `fresh` is the agreed read from the retry, when there was one.
 */
export async function alertMakerChecker(maker: Pick<AlertExtraction, "alertType" | "products">, reread: Reread): Promise<{ agree: boolean; conflicts: Unclear[]; attempts: number; fresh?: Pick<AlertExtraction, "alertType" | "products"> }> {
  const tryCompare = async (m: Pick<AlertExtraction, "alertType" | "products">) => {
    try {
      return compareFields(fieldsOf(m), fieldsOf(await reread()));
    } catch (e) {
      return [{ field: "Source page", value: "", why: `CORE could not re-read the page (${String(e).slice(0, 80)})` }];
    }
  };
  const first = await tryCompare(maker);
  if (!first.length) return { agree: true, conflicts: [], attempts: 1 };
  let fresh: Pick<AlertExtraction, "alertType" | "products"> | undefined;
  try {
    fresh = await reread();
  } catch {
    return { agree: false, conflicts: first, attempts: 2 };
  }
  const second = await tryCompare(fresh);
  if (!second.length) return { agree: true, conflicts: [], attempts: 2, fresh };
  return { agree: false, conflicts: second, attempts: 2 };
}

/** Generic maker-checker for agents whose work is a decision a second rule can re-derive. */
export async function checkTwice<T>(make: () => Promise<T>, check: (made: T) => Promise<{ agree: boolean; why: string }>): Promise<{ made: T; agree: boolean; why: string }> {
  const made = await make();
  const c = await check(made);
  return { made, agree: c.agree, why: c.why };
}
