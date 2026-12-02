// WHO Medical Product Alerts: a second source, matched by product name, manufacturer and batch.
// Always amber (never red) unless NAFDAC confirms with its own alert: red authenticity comes only
// from an approved NAFDAC alert (safety principle 4).
import { normalizeBatch } from "./nrn.js";

export type WhoProduct = { name: string; batches: string[]; manufacturer: string | null };

const STOP = new Set(["tablets", "tablet", "capsules", "capsule", "injection", "syrup", "suspension", "solution", "vaccine", "mg", "ml", "for", "and", "the", "of", "oral", "powder", "cream"]);

/** The distinctive words of a product name (brand and ingredient), lower case. */
export function nameTokens(name: string): string[] {
  return (name.toLowerCase().match(/[a-z][a-z0-9-]{3,}/g) ?? []).filter((w) => !STOP.has(w));
}

/**
 * Whether a pack matches a WHO alert product. The pack's name must contain every distinctive word
 * of the alert's product name (so "Darzalex" never matches "Darzalex-like" by chance), and when the
 * alert lists batches the pack's batch must be one of them. Without a listed batch the match is by
 * name only, and the reason says to check the batch with a pharmacist.
 */
export function whoMatch(p: WhoProduct, pack: { name: string; batch: string | null; manufacturer?: string | null }): "name+batch" | "name" | null {
  const want = nameTokens(p.name);
  if (!want.length) return null;
  const have = new Set(nameTokens(pack.name));
  if (!want.every((w) => have.has(w))) return null;
  if (p.manufacturer && pack.manufacturer && !pack.manufacturer.toLowerCase().includes(p.manufacturer.toLowerCase().split(/\s+/)[0]!)) return null;
  const batches = p.batches.map(normalizeBatch).filter((b): b is string => !!b);
  if (!batches.length) return "name";
  const b = normalizeBatch(pack.batch);
  return b && batches.includes(b) ? "name+batch" : null;
}

export function whoReasonText(alertTitle: string, matchedOn: "name+batch" | "name"): { en: string; pcm: string } {
  return matchedOn === "name+batch"
    ? {
        en: `WHO has a medical product alert for this product and batch (${alertTitle}). NAFDAC has not confirmed it for Nigeria. Ask your pharmacist before taking it.`,
        pcm: `WHO don put alert for this product and batch (${alertTitle}). NAFDAC never confirm am for Nigeria. Ask your pharmacist before you take am.`,
      }
    : {
        en: `WHO has a medical product alert for a product with this name (${alertTitle}). Check the batch on your pack with your pharmacist.`,
        pcm: `WHO don put alert for product wey get this name (${alertTitle}). Check the batch for your pack with your pharmacist.`,
      };
}
