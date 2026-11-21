import { extractText, getDocumentProxy } from "unpdf";
import { politeFetch } from "./http.js";
import type { ModelClient, Usage } from "./model.js";

export type LeafletResult = {
  text: string | null;
  method: "pdf-text" | "vision" | "none";
  status: "ok" | "empty" | "failed";
  pages: number | null;
  pdf: Buffer | null;
  usage?: Usage;
  error?: string;
};

const MIN_CHARS = 300;

export async function pdfText(buf: Buffer): Promise<{ text: string; pages: number }> {
  const doc = await getDocumentProxy(new Uint8Array(buf));
  const { totalPages, text } = await extractText(doc, { mergePages: true });
  return { text: text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim(), pages: totalPages };
}

const OCR_SYSTEM = `You transcribe scanned medicine leaflets (SmPC or patient leaflets).
Copy the printed text exactly, in reading order, keeping section headings. Do not summarise, correct or add anything.`;

/** Downloads a leaflet PDF and extracts its text. Falls back to the vision model for scanned pages. */
export async function fetchLeafletText(url: string, model: ModelClient | null, opts: { forceVision?: boolean } = {}): Promise<LeafletResult> {
  let pdf: Buffer;
  try {
    const res = await politeFetch(url);
    if (!res.ok) return { text: null, method: "none", status: "failed", pages: null, pdf: null, error: `HTTP ${res.status}` };
    pdf = Buffer.from(await res.arrayBuffer());
  } catch (e) {
    return { text: null, method: "none", status: "failed", pages: null, pdf: null, error: String(e).slice(0, 500) };
  }
  if (pdf.subarray(0, 4).toString() !== "%PDF") return { text: null, method: "none", status: "failed", pages: null, pdf: null, error: "not a PDF" };

  let pages: number | null = null;
  if (!opts.forceVision) try {
    const r = await pdfText(pdf);
    pages = r.pages;
    if (r.text.length >= MIN_CHARS) return { text: r.text, method: "pdf-text", status: "ok", pages, pdf };
  } catch (e) {
    if (!model) return { text: null, method: "none", status: "failed", pages, pdf, error: String(e).slice(0, 500) };
  }
  if (!model || pdf.length > 15 * 1024 * 1024) return { text: null, method: "none", status: "empty", pages, pdf };
  try {
    const r = await model.text({
      system: OCR_SYSTEM,
      parts: [
        { type: "text", text: "Transcribe this leaflet." },
        { type: "pdf", filename: "leaflet.pdf", dataUrl: `data:application/pdf;base64,${pdf.toString("base64")}` },
      ],
      maxTokens: 6000,
    });
    const text = r.text.trim();
    return { text: text.length >= MIN_CHARS ? text : null, method: "vision", status: text.length >= MIN_CHARS ? "ok" : "empty", pages, pdf, usage: r.usage };
  } catch (e) {
    return { text: null, method: "vision", status: "failed", pages, pdf, error: String(e).slice(0, 500) };
  }
}
