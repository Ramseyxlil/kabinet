// Azure AI Content Safety: every Ask Kabinet question and answer is checked for harmful content,
// and questions for attempts to override the instructions (Prompt Shields). Entra auth.
import { azureCredential } from "./azure.js";

export type SafetyVerdict = { blocked: boolean; reason: string | null };

export interface ContentSafety {
  analyze(text: string): Promise<SafetyVerdict>;
  /** Detects a user message that tries to change the assistant's instructions. */
  shieldPrompt(userText: string): Promise<SafetyVerdict>;
}

/** Severity at or above this (0, 2, 4, 6 scale) blocks the text. */
const BLOCK_AT = 4;

class AzureContentSafety implements ContentSafety {
  private endpoint = (process.env.CONTENT_SAFETY_ENDPOINT ?? "").replace(/\/$/, "");

  private async call(path: string, body: unknown): Promise<Record<string, unknown>> {
    const tok = await azureCredential().getToken("https://cognitiveservices.azure.com/.default");
    const r = await fetch(`${this.endpoint}/contentsafety/${path}?api-version=2024-09-01`, {
      method: "POST",
      headers: { Authorization: `Bearer ${tok!.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error(`content safety ${r.status}`);
    return (await r.json()) as Record<string, unknown>;
  }

  async analyze(text: string): Promise<SafetyVerdict> {
    const j = await this.call("text:analyze", { text: text.slice(0, 10000), outputType: "FourSeverityLevels" });
    const hits = ((j.categoriesAnalysis as { category: string; severity: number }[]) ?? []).filter((c) => c.severity >= BLOCK_AT);
    return { blocked: hits.length > 0, reason: hits.map((h) => h.category).join(",") || null };
  }

  async shieldPrompt(userText: string): Promise<SafetyVerdict> {
    const j = await this.call("text:shieldPrompt", { userPrompt: userText.slice(0, 10000), documents: [] });
    const attack = (j.userPromptAnalysis as { attackDetected?: boolean } | undefined)?.attackDetected === true;
    return { blocked: attack, reason: attack ? "prompt_attack" : null };
  }
}

/** When the service cannot be reached, the question is refused rather than answered unchecked. */
let client: ContentSafety | undefined;
export const contentSafety = (): ContentSafety => (client ??= new AzureContentSafety());
export const setContentSafety = (c: ContentSafety | undefined) => void (client = c);
