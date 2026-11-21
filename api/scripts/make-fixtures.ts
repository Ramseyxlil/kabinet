// Generates synthetic medicine pack photos with clear printed text (name, NRN, batch, expiry)
// for tests and the live end-to-end check. Output: api/test/fixtures/packs/*.png
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderSvg } from "../src/lib/sharecard.js";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "test", "fixtures", "packs");
mkdirSync(out, { recursive: true });

export type FixturePack = {
  file: string;
  name: string;
  ingredients: string;
  strength: string;
  form: string;
  nrn: string;
  batch: string;
  mfg: string;
  exp: string;
  color: string;
};

// NRNs for the green case come from the live Greenbook at build time (see scripts/e2e.ts).
export const FIXTURES: FixturePack[] = [
  { file: "green-front.png", name: "Flu-Cof Tablets", ingredients: "Paracetamol, Pseudoephedrine, Chlorphenamine, Dextromethorphan", strength: "325 mg / 30 mg / 2 mg / 15 mg", form: "Tablets", nrn: "B4-4561", batch: "FC24117", mfg: "01/2025", exp: "12/2027", color: "#1B6FB5" },
  { file: "amber-front.png", name: "Zentrofen Forte", ingredients: "Ibuprofen", strength: "400 mg", form: "Tablets", nrn: "Z9-0000417", batch: "ZF77120", mfg: "03/2025", exp: "03/2028", color: "#7B3FA0" },
  { file: "red-para-syrup.png", name: "Paracetamol Paediatric Syrup", ingredients: "Paracetamol", strength: "120 mg / 5 ml", form: "Syrup", nrn: "04-6810", batch: "PS25031", mfg: "02/2025", exp: "02/2028", color: "#C0392B" },
  { file: "red-cold-syrup.png", name: "Ibucap Cold & Flu Syrup", ingredients: "Paracetamol, Phenylephrine, Chlorphenamine", strength: "125 mg / 2.5 mg / 1 mg per 5 ml", form: "Syrup", nrn: "B4-6718", batch: "IC25092", mfg: "05/2025", exp: "05/2027", color: "#D35400" },
];

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

export function packSvg(p: FixturePack): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900">
  <rect width="1200" height="900" fill="#D9D4CB"/>
  <g transform="rotate(-2 600 450)">
    <rect x="110" y="90" width="980" height="720" rx="18" fill="#FFFFFF" stroke="#9AA19C" stroke-width="3"/>
    <rect x="110" y="90" width="980" height="150" rx="18" fill="${p.color}"/>
    <text x="150" y="190" font-family="Plus Jakarta Sans" font-weight="800" font-size="64" fill="#FFFFFF">${esc(p.name)}</text>
    <text x="150" y="300" font-family="Plus Jakarta Sans" font-weight="700" font-size="34" fill="#14201B">${esc(p.ingredients)}</text>
    <text x="150" y="352" font-family="Plus Jakarta Sans" font-size="32" fill="#14201B">${esc(p.strength)}  |  ${esc(p.form)}</text>
    <line x1="150" y1="400" x2="1050" y2="400" stroke="#C7CCC7" stroke-width="2"/>
    <text x="150" y="470" font-family="Plus Jakarta Sans" font-weight="700" font-size="38" fill="#14201B">NAFDAC REG. NO: ${esc(p.nrn)}</text>
    <text x="150" y="540" font-family="Plus Jakarta Sans" font-weight="700" font-size="38" fill="#14201B">BATCH NO: ${esc(p.batch)}</text>
    <text x="150" y="610" font-family="Plus Jakarta Sans" font-weight="700" font-size="38" fill="#14201B">MFG: ${esc(p.mfg)}     EXP: ${esc(p.exp)}</text>
    <text x="150" y="700" font-family="Plus Jakarta Sans" font-size="26" fill="#4F5A54">Store below 30°C. Keep out of reach of children. Read the leaflet before use.</text>
    <text x="150" y="760" font-family="Plus Jakarta Sans" font-size="24" fill="#4F5A54">Synthetic test pack generated for automated tests. Not a real product label.</text>
  </g>
</svg>`;
}

async function main() {
  for (const p of FIXTURES) {
    const png = await renderSvg(packSvg(p));
    writeFileSync(join(out, p.file), png);
    console.log(`wrote ${p.file} (${png.length} bytes)`);
  }
  writeFileSync(join(out, "fixtures.json"), JSON.stringify(FIXTURES, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
