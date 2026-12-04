// Every queue that used to wait for the owner is cleared by agents, maker and checker (4 Dec 2026).
// Only safety rule changes and legal or regulator requests stay with the owner, and those never
// block anything (see registry.ts). Each decision goes through act(): the policy engine, CORE's
// second check and the action log apply, and a decision can be undone from the log.
import type { Db } from "../lib/db.js";
import { getState, setState } from "../lib/agents.js";
import { decide } from "../lib/approvalEffects.js";
import { pj } from "../lib/json.js";
import { act, registerUndo } from "./policy.js";
import { looksLikeInjection } from "./untrusted.js";

const hoursAgo = (n: number) => new Date(Date.now() - n * 3_600_000);

/** Undo for a queue decision: the item goes back to pending, so the agents (or the owner) look again. */
registerUndo("reopen_approval", async (d, u) => {
  await d.approval.updateMany({ where: { id: String(u.id) }, data: { status: "pending", decidedAt: null, decidedBy: null, deadline: new Date(Date.now() + 72 * 3_600_000) } });
  return "item back in the queue";
});

const norm = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();

/** LEDGER's checker for a regenerated explanation: every quote is in the leaflet, word for word. */
export function quotesInLeaflet(quotes: string[], leaflet: string): { agree: boolean; why: string } {
  if (!quotes.length) return { agree: false, why: "the explanation has no quotes from the leaflet" };
  const l = norm(leaflet);
  const missing = quotes.filter((q) => !l.includes(norm(q)));
  return missing.length ? { agree: false, why: `${missing.length} of ${quotes.length} quotes are not in the leaflet` } : { agree: true, why: `all ${quotes.length} quotes are in the leaflet` };
}

/** HERALD's checker for a large broadcast: both languages, nothing that reads like instructions, only Kabinet's own links. */
export function broadcastChecker(b: { titleEn: string; titlePcm: string | null; bodyEn: string; bodyPcm: string | null }): { agree: boolean; why: string } {
  const all = [b.titleEn, b.titlePcm ?? "", b.bodyEn, b.bodyPcm ?? ""].join("\n");
  if (!b.titleEn.trim() || !b.bodyEn.trim() || !b.titlePcm?.trim() || !b.bodyPcm?.trim()) return { agree: false, why: "a language is missing" };
  if (looksLikeInjection(all)) return { agree: false, why: "the text reads like instructions" };
  const links = all.match(/https?:\/\/[^\s)]+/g) ?? [];
  if (links.some((l) => !/^https:\/\/([a-z0-9-]+\.)*(kabinet\.ng|kabinet\.app|azurewebsites\.net)\b/i.test(l))) return { agree: false, why: "it links outside Kabinet" };
  return { agree: true, why: "both languages, Kabinet links only" };
}

const words = (s: string) => new Set(norm(s).replace(/[^a-z0-9{} ]+/g, " ").split(" ").filter((w) => w.length > 2));
/** The translation checker: a second, independent translation back to English must say the same thing. */
export function translationChecker(source: string, draft: string, back: string | null, safety: boolean): { agree: boolean; why: string } {
  const ph = (s: string) => [...s.matchAll(/\{[a-zA-Z]+\}/g)].map((m) => m[0]).sort().join(",");
  if (ph(source) !== ph(draft)) return { agree: false, why: "placeholders differ" };
  const nums = (s: string) => [...s.matchAll(/\d+/g)].map((m) => m[0]).sort().join(",");
  if (nums(source) !== nums(draft)) return { agree: false, why: "numbers differ" };
  if (!back) return { agree: false, why: "no back-translation" };
  const a = words(source);
  const b = words(back);
  if (!a.size) return { agree: true, why: "nothing to compare" };
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  const score = both / a.size;
  const need = safety ? 0.75 : 0.6;
  return score >= need ? { agree: true, why: `back-translation matches ${Math.round(score * 100)}%` } : { agree: false, why: `back-translation matches only ${Math.round(score * 100)}% (needs ${need * 100}%)` };
}

export type QueueDeps = {
  /** SCOUT and CORE re-read the alerts still held (publishes those that now agree). */
  retriage?: () => Promise<unknown>;
  /** Two independent reads of the Greenbook site: null when healthy, else what looked wrong. */
  greenbookCheck?: () => Promise<string | null>;
  /** Translation back to English (a different service from the one that drafted it). */
  toEnglish?: (text: string, from: "yo" | "ha" | "ig") => Promise<string | null>;
};

/** Clears the queues. Runs every 30 minutes on the Functions scheduler. */
export async function clearQueues(d: Db, deps: QueueDeps = {}): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  const inc = (k: string) => (counts[k] = (counts[k] ?? 0) + 1);
  if (deps.retriage) await deps.retriage().catch(() => undefined);

  for (const a of await d.approval.findMany({ where: { status: "pending", kind: { notIn: ["safety_rule_change", "legal_request"] } }, orderBy: { createdAt: "asc" }, take: 50 })) {
    const undo = { kind: "reopen_approval", id: a.id };
    if (a.kind === "alert_approve") {
      // Still held after the re-read: SCOUT's and CORE's reads differ. Not published; the alert
      // stays in the alerts list, and Undo puts it back in the queue.
      if (a.createdAt > hoursAgo(6)) continue;
      const r = await act(d, { agent: "SCOUT", action: "alerts.decide", input: `alert ${a.refId ?? a.id}`, reason: "SCOUT and CORE still read the notice differently after two reads" }, async () => {
        const x = await decide(d, a.id, "rejected", "agent:SCOUT+CORE", "two independent reads still differ");
        return { result: x.effect, summary: x.effect, undo };
      });
      if (r.status === "done") inc("alerts_not_published");
    } else if (a.kind === "alert_retract") {
      // A notice, not a question: PROBE watches what auto-approved alerts do.
      const r = await act(d, { agent: "SCOUT", action: "alerts.decide", input: `alert ${a.refId ?? a.id}`, reason: "notice of an auto-approval; PROBE watches the effect" }, async () => {
        const x = await decide(d, a.id, "rejected", "agent:SCOUT+CORE", "kept; PROBE watches");
        return { result: x.effect, summary: x.effect, undo };
      });
      if (r.status === "done") inc("notices_closed");
    } else if (a.kind === "output_report") {
      const [productId, lang] = (a.refId ?? "").split(":");
      const ex = productId && lang ? await d.explainCache.findFirst({ where: { productId: Number(productId), lang }, orderBy: { createdAt: "desc" } }) : null;
      const leaflet = productId ? await d.leafletText.findUnique({ where: { productId: Number(productId) } }) : null;
      const check = ex && leaflet?.text ? quotesInLeaflet(pj<string[]>(ex.quotes, []), leaflet.text) : { agree: false, why: "no regenerated explanation to check" };
      const r = await act(d, { agent: "LEDGER", action: "explanations.decide", input: `report ${a.refId ?? a.id}`, reason: check.why }, async () => {
        const x = await decide(d, a.id, check.agree ? "approved" : "rejected", "agent:LEDGER+CORE", check.why);
        return { result: x.effect, summary: x.effect, undo };
      });
      if (r.status === "done") inc(check.agree ? "explanations_published" : "explanations_kept_hidden");
    } else if (a.kind === "broadcast") {
      const b = a.refId ? await d.broadcast.findUnique({ where: { id: a.refId } }) : null;
      const check = b ? broadcastChecker(b) : { agree: false, why: "broadcast not found" };
      const r = await act(d, { agent: "HERALD", action: "broadcast.send_large", input: `broadcast ${a.refId}`, reason: check.why }, async () => {
        const x = await decide(d, a.id, check.agree ? "approved" : "rejected", "agent:HERALD+CORE", check.why);
        return { result: x.effect, summary: x.effect };
      });
      if (r.status === "done") inc(check.agree ? "broadcasts_sent" : "broadcasts_cancelled");
    } else if (a.kind === "greenbook_unfreeze") {
      if (!deps.greenbookCheck) continue;
      const wrong = await deps.greenbookCheck().catch((e) => `check failed: ${String(e).slice(0, 80)}`);
      // Still wrong: stay frozen on the last good copy and look again next time.
      if (wrong) continue;
      const r = await act(d, { agent: "LEDGER", action: "greenbook.unfreeze", input: "greenbook", reason: "two independent reads of the site look right again" }, async () => {
        const x = await decide(d, a.id, "approved", "agent:LEDGER+CORE", "two reads look right");
        return { result: x.effect, summary: x.effect, undo: { kind: "refreeze" } };
      });
      if (r.status === "done") inc("greenbook_resumed");
    }
  }

  // A freeze whose item already closed (for example by the old deadline) is still looked at daily.
  const frozen = await getState<{ since: string } | null>(d, "greenbook-frozen", null);
  if (frozen && deps.greenbookCheck && !(await d.approval.findFirst({ where: { status: "pending", kind: "greenbook_unfreeze" } }))) {
    const last = await getState<string | null>(d, "greenbook-frozen-checked", null);
    if (!last || Date.now() - new Date(last).getTime() > 20 * 3_600_000) {
      await setState(d, "greenbook-frozen-checked", new Date().toISOString());
      const wrong = await deps.greenbookCheck().catch(() => "check failed");
      if (!wrong) {
        const r = await act(d, { agent: "LEDGER", action: "greenbook.unfreeze", input: "greenbook", reason: "two independent reads of the site look right again" }, async () => {
          await setState(d, "greenbook-frozen", null);
          return { result: true, summary: "Greenbook sync resumed", undo: { kind: "refreeze" } };
        });
        if (r.status === "done") inc("greenbook_resumed");
      }
    }
  }

  // Translations: drafted by Azure Translator; LEDGER approves when a second translation back to
  // English says the same thing (CORE's rate check applies). The rest stay drafts (English shows).
  if (deps.toEnglish) {
    const drafts = await d.translationString.findMany({ where: { status: "draft", lang: { in: ["yo", "ha", "ig"] } }, take: 40, orderBy: [{ safety: "desc" }, { key: "asc" }] });
    for (const t of drafts) {
      const back = await deps.toEnglish(t.draft, t.lang as "yo" | "ha" | "ig").catch(() => null);
      const check = translationChecker(t.source, t.draft, back, t.safety);
      if (!check.agree) {
        await d.translationString.update({ where: { id: t.id }, data: { status: "needs_rework", reviewedBy: "agent:LEDGER+CORE", reviewedAt: new Date() } });
        inc("translations_need_rework");
        continue;
      }
      const r = await act(d, { agent: "LEDGER", action: "translations.review", input: `${t.lang}:${t.key}`, reason: check.why }, async () => {
        await d.translationString.update({ where: { id: t.id }, data: { status: "approved", text: t.draft, reviewedBy: "agent:LEDGER+CORE", reviewedAt: new Date() } });
        return { result: true, summary: `${t.lang}:${t.key} approved (${check.why})`, undo: { kind: "translation_draft", id: t.id } };
      });
      if (r.status === "done") inc("translations_approved");
    }
  }
  return counts;
}

registerUndo("refreeze", async (d) => {
  await setState(d, "greenbook-frozen", { since: new Date().toISOString(), reason: "undo: frozen again" });
  return "Greenbook sync frozen again";
});
registerUndo("translation_draft", async (d, u) => {
  await d.translationString.updateMany({ where: { id: String(u.id) }, data: { status: "draft", text: null } });
  return "translation back to draft";
});
