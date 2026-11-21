import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mapGreenbookRow, parseGreenbookDetail, type GreenbookPage } from "../../api/src/lib/greenbook.js";
import { initialStatus, nrnsInText, postToAlert, type AlertExtraction, type WpPost } from "../../api/src/lib/alerts.js";
import { pdfText } from "../../api/src/lib/leaflet.js";
import { MemoryBlobStore, setBlobStore } from "../../api/src/lib/blob.js";
import type { ModelClient } from "../../api/src/lib/model.js";
import { fakeDb } from "../../api/test/fakeDb.js";
import { greenbookSync, upsertRows } from "../src/jobs/greenbook.js";
import { alertsPoll, reviewFields } from "../src/jobs/alerts.js";
import { purgeDeleted } from "../src/jobs/purge.js";

const fx = (f: string) => readFileSync(join(__dirname, "fixtures", f), "utf8");
const page = JSON.parse(fx("greenbook-page.json")) as GreenbookPage;
const posts = JSON.parse(fx("nafdac-alerts-page.json")) as WpPost[];

/** A tiny valid PDF with one page of text, built by hand. */
function makePdf(text: string): Buffer {
  const stream = `BT /F1 10 Tf 40 760 Td 12 TL ${text.match(/.{1,90}(\s|$)/g)!.map((l) => `(${l.replace(/[()\\]/g, "")}) Tj T*`).join(" ")} ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  body += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(body, "latin1");
}

const SMPC = "Summary of product characteristics. Therapeutic indications: relief of fever and pain. Posology: Adults: 2 tablets every 6 hours. Not recommended for children under 12 years. Pregnancy: use only if clearly needed. Side effects: rash. Storage: below 30C. ".repeat(3);

describe("Greenbook parsing", () => {
  it("maps list rows into products", () => {
    expect(page.data.length).toBe(100);
    const m = page.data.map(mapGreenbookRow);
    for (const p of m) {
      expect(p.greenbookId).toBeGreaterThan(0);
      expect(p.detailUrl).toMatch(/^https:\/\/greenbook\.nafdac\.gov\.ng\/products\/details\/\d+$/);
      expect(p.name).not.toMatch(/[#*]/);
      expect(p.contentHash).toHaveLength(64);
      expect(JSON.parse(p.ingredients)).toBeInstanceOf(Array);
    }
    expect(m.filter((p) => /^[A-Z0-9]{1,3}-\d{3,7}$/.test(p.nrn)).length).toBeGreaterThan(90);
  });
  it("is stable: same row, same hash", () => {
    expect(mapGreenbookRow(page.data[0]!).contentHash).toBe(mapGreenbookRow(structuredClone(page.data[0]!)).contentHash);
  });
  it("treats NA as empty", () => {
    const m = mapGreenbookRow({ ...page.data[0]!, atc: "NA", strength: "NA", smpc: "" });
    expect(m.atc).toBeNull();
    expect(m.strength).toBeNull();
    expect(m.smpcUrl).toBeNull();
  });
  it("reads the detail page", () => {
    const d = parseGreenbookDetail(fx("greenbook-detail-91.html"));
    expect(d.manufacturer).toBe("Osaka Pharmaceuticals Pvt. Ltd");
    expect(d.country).toBe("INDIA");
    expect(d.marketingCategory).toMatch(/Over-the-counter/);
  });
  it("extracts PDF text", async () => {
    const r = await pdfText(makePdf(SMPC));
    expect(r.pages).toBe(1);
    expect(r.text).toContain("Not recommended for children under 12 years");
  });
});

describe("NAFDAC alert parsing", () => {
  it("turns WordPress posts into alerts", () => {
    const a = postToAlert(posts[0]!);
    expect(a.sourceUrl).toMatch(/^https:\/\/nafdac\.gov\.ng\//);
    expect(a.title).toContain("Public Alert");
    expect(a.title).not.toMatch(/&#\d+;/);
    expect(a.bodyText.length).toBeGreaterThan(200);
    expect(a.bodyText).not.toMatch(/<[a-z]/i);
    expect(a.publishedAt.getUTCFullYear()).toBe(2026);
  });
  it("finds NRNs written in alert text", () => {
    expect(nrnsInText("The product (NAFDAC Reg. No: A4-1234) and NRN: 04 5678 are affected")).toEqual(["A4-1234", "04-5678"]);
  });
  it("skips non-medicines and foreign-only recalls, never auto-approves", () => {
    const base: AlertExtraction = { products: [], alertType: "counterfeit", isMedicine: true, concernsNigeria: true, reason: "r" };
    expect(initialStatus(base).status).toBe("pending_review");
    expect(initialStatus({ ...base, isMedicine: false }).status).toBe("skipped");
    expect(initialStatus({ ...base, concernsNigeria: false }).status).toBe("skipped");
  });
  it("merges model and regex NRNs and normalises batches", () => {
    const f = reviewFields({ products: [{ name: "X", nrn: "a4 1234", batches: ["Batch No: BX-1"], manufacturer: "M" }], alertType: "recall", isMedicine: true, concernsNigeria: true, reason: "" }, "NAFDAC Reg. No: B4-9999");
    expect(f.nrns.sort()).toEqual(["A4-1234", "B4-9999"]);
    expect(f.batches).toEqual(["BX1"]);
  });
});

describe("jobs with mocked sites", () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    setBlobStore(new MemoryBlobStore());
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.startsWith("https://greenbook.nafdac.gov.ng/?")) {
        const start = Number(new URL(url).searchParams.get("start"));
        const data = start === 0 ? page.data.slice(0, 60) : start === 60 ? page.data.slice(60) : [];
        return new Response(JSON.stringify({ recordsTotal: 100, data }), { status: 200 });
      }
      if (url.includes("/products/details/")) return new Response(fx("greenbook-detail-91.html"), { status: 200 });
      if (url.includes("smpc")) return new Response(new Uint8Array(makePdf(SMPC)), { status: 200 });
      if (url.includes("/wp-json/wp/v2/posts")) {
        const p = Number(new URL(url).searchParams.get("page"));
        return new Response(JSON.stringify(p === 1 ? posts : []), { status: 200, headers: { "x-wp-totalpages": "1" } });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("greenbook sync walks the list, then fetches leaflets and details, and is idempotent", async () => {
    const d = fakeDb();
    const log = () => undefined;
    // Force a 1-second gap per host to stay quick in tests.
    const counts = await greenbookSync(d as never, null, log, 0.25);
    expect(counts.created).toBe(100);
    expect(counts.listComplete).toBe(1);
    expect(await d.product.count()).toBe(100);
    const runs = await d.syncRun.findMany({});
    expect(runs[0]!.status).toMatch(/ok|partial/);
    // A page that repeats a product must not fail.
    const dup = { inc: vi.fn() };
    await upsertRows(d as never, [page.data[0]!, page.data[0]!], dup);
    const again = { inc: vi.fn() };
    await upsertRows(d as never, page.data, again);
    expect(again.inc).toHaveBeenCalledWith("unchanged", 100);
  }, 60_000);

  it("alerts poll stores new alerts as pending or skipped, and skips ones already seen", async () => {
    const d = fakeDb();
    const model: ModelClient = {
      json: async <T,>() => ({ data: { products: [{ name: "BPPL Artemether/Lumefantrine", nrn: null, batches: ["B123"], manufacturer: null }], alertType: "substandard", isMedicine: true, concernsNigeria: true, reason: "seized" } as T, usage: { promptTokens: 10, completionTokens: 5 } }),
      text: async () => ({ text: "", usage: { promptTokens: 0, completionTokens: 0 } }),
    };
    const c1 = await alertsPoll(d as never, model, () => undefined, 1);
    expect(c1.pending_review).toBe(posts.length);
    const all = await d.alert.findMany({});
    expect(all.every((a) => a.status === "pending_review")).toBe(true);
    const c2 = await alertsPoll(d as never, model, () => undefined, 1);
    expect(c2.pending_review ?? 0).toBe(0);
    expect(c2.seen).toBe(posts.length);
  }, 60_000);

  it("purge removes a soft-deleted household and its photos", async () => {
    const d = fakeDb();
    const store = new MemoryBlobStore();
    setBlobStore(store);
    const hh = await d.household.create({ data: { deletedAt: new Date() } });
    await d.snap.create({ data: { householdId: hh.id, photoPaths: JSON.stringify(["2026-11-21/x/front.png"]) } });
    await store.put("pack-photos", "2026-11-21/x/front.png", Buffer.from("x"), "image/png");
    await d.person.create({ data: { householdId: hh.id, displayName: "A", healthEnc: "v1.x" } });
    await d.deletionRequest.create({ data: { householdId: hh.id, identityHash: "h", source: "app", softDeletedAt: new Date() } });
    const c = await purgeDeleted(d as never, () => undefined);
    expect(c.households).toBe(1);
    expect(await d.person.count({ where: { householdId: hh.id } })).toBe(0);
    expect(await d.snap.count({ where: { householdId: hh.id } })).toBe(0);
    expect(await store.exists("pack-photos", "2026-11-21/x/front.png")).toBe(false);
    expect((await d.deletionRequest.findMany({}))[0]!.status).toBe("done");
  });
});
