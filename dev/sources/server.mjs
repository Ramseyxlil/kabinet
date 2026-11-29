// Fake NAFDAC Greenbook and NAFDAC alerts site for the local dev stack. Serves the same shapes the
// real sites do, built from the saved test responses plus the fixture packs, so the scrapers, the
// alert triage and alert matching run end to end with no internet. No dependencies.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = process.env.FIXTURES_DIR ?? join(here, "..", "..", "functions", "test", "fixtures");
const PORT = Number(process.env.PORT ?? 8090);
const SELF = process.env.SOURCES_BASE ?? `http://localhost:${PORT}`;

// --- Greenbook: the saved page of 100 real rows, plus the fixture packs that should come out green ---
const saved = JSON.parse(readFileSync(join(fixtures, "greenbook-page.json"), "utf8"));
const fixtureRow = (id, nrn, name, ingredient, form) => ({
  product_id: id, NAFDAC: nrn, product_name: name, ingredient_name: ingredient, form_name: form, route_name: "Oral",
  strength: "NA", pack_size: "1 pack", applicant_name: "Local Fixture Pharma Ltd", category_name: "Drugs",
  status: "Active", approval_date: "2024-01-15", expiry_date: "2029-12-31", atc: "NA", smpc: "",
});
const rows = [
  ...saved.data.map((r) => ({ ...r, smpc: "" })),
  fixtureRow(91, "B4-4561", "Flu-Cof Tablets", "Paracetamol, Pseudoephedrine, Chlorphenamine, Dextromethorphan", "Tablet"),
  fixtureRow(105, "B4-6718", "Ibucap Cold & Flu Syrup", "Paracetamol, Phenylephrine, Chlorphenamine", "Syrup"),
  fixtureRow(500, "04-6810", "Paracetamol Paediatric Syrup", "Paracetamol", "Syrup"),
];
// Every product links to a leaflet-free detail page, so nothing is fetched from the real site.
const detailHtml = readFileSync(join(fixtures, "greenbook-detail-91.html"), "utf8").replace(/href="https?:\/\/[^"]*smpc[^"]*"/gi, 'href="#"');

// --- NAFDAC alerts: the saved posts, plus one recall that matches a fixture pack ---
const posts = [
  {
    id: 990001,
    date: new Date(Date.now() - 86_400_000).toISOString().slice(0, 19),
    modified: new Date(Date.now() - 86_400_000).toISOString().slice(0, 19),
    link: `${SELF}/local-recall-paracetamol-paediatric-syrup`,
    title: { rendered: "Public Alert No. 999/2026: Recall of Paracetamol Paediatric Syrup (local test alert)" },
    content: { rendered: "<p>This is a test alert served by the local dev stack. It is not a real NAFDAC notice.</p><p>Product: Paracetamol Paediatric Syrup. NAFDAC Reg. No: 04-6810. Batch No: PS25031. Reason: recall of a substandard batch.</p>" },
  },
  ...JSON.parse(readFileSync(join(fixtures, "nafdac-alerts-page.json"), "utf8")),
];

const json = (res, body, headers = {}) => {
  res.writeHead(200, { "Content-Type": "application/json", ...headers });
  res.end(JSON.stringify(body));
};

createServer((req, res) => {
  const url = new URL(req.url ?? "/", SELF);
  if (url.pathname === "/health") return json(res, { ok: true, products: rows.length, alerts: posts.length });
  if (url.pathname === "/" && url.searchParams.has("draw")) {
    const start = Number(url.searchParams.get("start") ?? 0);
    const length = Number(url.searchParams.get("length") ?? 50);
    return json(res, { draw: Number(url.searchParams.get("draw")), recordsTotal: rows.length, recordsFiltered: rows.length, data: rows.slice(start, start + length) });
  }
  if (/^\/products\/details\/\d+$/.test(url.pathname)) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(detailHtml);
  }
  if (url.pathname === "/wp-json/wp/v2/posts") {
    const perPage = Number(url.searchParams.get("per_page") ?? 10);
    const page = Number(url.searchParams.get("page") ?? 1);
    const totalPages = Math.max(1, Math.ceil(posts.length / perPage));
    return json(res, posts.slice((page - 1) * perPage, page * perPage), { "X-WP-Total": String(posts.length), "X-WP-TotalPages": String(totalPages) });
  }
  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("not found");
}).listen(PORT, () => console.log(JSON.stringify({ msg: "fake Greenbook and NAFDAC alerts ready", port: PORT, products: rows.length, alerts: posts.length })));
