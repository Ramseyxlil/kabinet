import type { Db } from "../../../api/src/lib/db.js";
import { agentRun } from "../../../api/src/lib/agents.js";
import { requestApproval } from "../../../api/src/lib/approvals.js";
import { buildExplanation, EXPLAIN_PROMPT_VERSION } from "../../../api/src/lib/explain.js";
import { sha256 } from "../../../api/src/lib/crypto.js";
import type { ModelClient } from "../../../api/src/lib/model.js";

export const REPORT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["category", "summary"],
  properties: {
    category: { type: "string", enum: ["dosing", "safety", "wrong_verdict", "translation", "unclear", "other"] },
    summary: { type: "string", description: "One short sentence describing the complaint." },
  },
};
export type ReportClass = { category: "dosing" | "safety" | "wrong_verdict" | "translation" | "unclear" | "other"; summary: string };
const CRITICAL = new Set(["dosing", "safety", "wrong_verdict"]);

/** Code decides what is critical; the model only sorts the complaint into a category. */
export function isCritical(c: ReportClass, kind: string): boolean {
  return CRITICAL.has(c.category) || kind === "verdict";
}

/**
 * Output report agent. The API already hid the reported explanation. This agent classifies the
 * report, regenerates the explanation from the leaflet (with the number filter), and publishes it,
 * except for dosing, safety or wrong-verdict reports, which wait for the owner (safe default: stay hidden).
 */
export async function handleOutputReports(d: Db, model: ModelClient): Promise<Record<string, number>> {
  const counts = { handled: 0, critical: 0, republished: 0 };
  const reports = await d.outputReport.findMany({ where: { triagedAt: null }, orderBy: { createdAt: "asc" }, take: 25 });
  for (const r of reports) {
    await agentRun(d, "output-report", "report-this", { reportId: r.id, kind: r.kind, refId: r.refId, reason: r.reason }, async () => {
      const { data } = await model.json<ReportClass>({
        system: "You sort user complaints about a medicine app's text into one category. Do not give advice.",
        parts: [{ type: "text", text: `Kind: ${r.kind}\nUser's reason: ${r.reason ?? "(none)"}\nReported text:\n${r.text.slice(0, 3000)}` }],
        schemaName: "report_class",
        schema: REPORT_SCHEMA,
        maxTokens: 150,
      });
      const critical = isCritical(data, r.kind);
      await d.outputReport.update({ where: { id: r.id }, data: { category: data.category, critical, triagedAt: new Date(), status: critical ? "awaiting_owner" : "auto_handled" } });
      counts.handled++;

      let regenerated = false;
      const productId = r.kind === "explanation" && r.refId ? Number(r.refId) : NaN;
      const lang = (r.lang === "pcm" ? "pcm" : "en") as "en" | "pcm";
      if (Number.isFinite(productId)) {
        const leaflet = await d.leafletText.findUnique({ where: { productId } });
        if (leaflet?.status === "ok" && leaflet.text) {
          const ex = await buildExplanation(model, leaflet.text, lang);
          const textHash = sha256(`${EXPLAIN_PROMPT_VERSION}|${lang}|${leaflet.text}`);
          await d.explainCache.updateMany({
            where: { productId, lang, textHash },
            data: { text: ex.text, quotes: JSON.stringify(ex.quotes), audioPath: null, durationMs: null, hidden: critical, hiddenReason: critical ? `report ${r.id} awaiting owner` : null },
          });
          regenerated = true;
          if (!critical) counts.republished++;
        }
      }
      if (critical) {
        counts.critical++;
        await requestApproval(d, {
          kind: "output_report",
          title: `User report (${data.category.replace("_", " ")}): please review`,
          summary: `A user reported ${r.kind} text as a ${data.category.replace("_", " ")} problem. The text is hidden from users now.${regenerated ? " A new version was generated from the leaflet and is waiting for you." : ""}`,
          evidence: [
            { label: "User's reason", value: r.reason ?? "(none given)" },
            { label: "Reported text", value: r.text.slice(0, 600), uncertain: "Reported by a user." },
            { label: "Category", value: data.category, source: data.summary },
          ],
          onApprove: regenerated ? "Publish the regenerated explanation." : "Mark the report as reviewed.",
          onReject: "Keep the explanation hidden.",
          safeDefault: "reject",
          refType: "explanation",
          refId: Number.isFinite(productId) ? `${productId}:${lang}` : r.id,
          dedupeKey: `output_report:${r.id}`,
          editPath: "/admin/#reports",
        });
      }
      return { decision: critical ? "escalate" : "regenerate_and_publish", reason: `${data.category}: ${data.summary}`, refId: r.id };
    });
  }
  return counts;
}
