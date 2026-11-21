// Renders the original Kabinet artwork: app icon (and adaptive foreground), store icon,
// feature graphic, and the sample pack used by the camera screen and screenshots.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderSvg } from "../src/lib/sharecard.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const GREEN = "#0E6B4C";

/** The mark: a medicine cabinet with a check on the top shelf. Drawn in a 100x100 box. */
function mark(color: string, stroke = 6.2) {
  return `<g fill="none" stroke="${color}" stroke-linecap="round" stroke-linejoin="round">
    <rect x="23" y="16" width="54" height="70" rx="8" stroke-width="${stroke}"/>
    <path d="M23 51 H77" stroke-width="${stroke}"/>
    <path d="M37 33.5 l9 8.5 l17 -16.5" stroke-width="${stroke + 1.2}"/>
  </g><circle cx="50" cy="68.5" r="4.6" fill="${color}"/>`;
}

const icon = (size: number, scale = 0.78) => {
  const s = (100 * scale) / 100;
  const off = (100 - 100 * scale) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">
  <rect width="100" height="100" fill="#FFFFFF"/>
  <g transform="translate(${off} ${off}) scale(${s})">${mark(GREEN)}</g></svg>`;
};

// Adaptive icon foreground: transparent, art inside the 66% safe zone.
const foreground = (size: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">
  <g transform="translate(22 22) scale(0.56)">${mark(GREEN, 6.6)}</g></svg>`;

const feature = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="500" viewBox="0 0 1024 500">
  <rect width="1024" height="500" fill="#F5F6F2"/>
  <circle cx="900" cy="80" r="220" fill="#E2F0E8"/>
  <circle cx="1010" cy="460" r="140" fill="#E2F0E8"/>
  <g transform="translate(72 70)">
    <rect width="96" height="96" rx="24" fill="${GREEN}"/>
    <g transform="translate(8 8) scale(0.8)">${mark("#FFFFFF", 7)}</g>
    <text x="120" y="66" font-family="Plus Jakarta Sans" font-weight="800" font-size="54" fill="#14201B">Kabinet</text>
  </g>
  <text x="72" y="262" font-family="Plus Jakarta Sans" font-weight="800" font-size="42" fill="#14201B">Check every medicine</text>
  <text x="72" y="314" font-family="Plus Jakarta Sans" font-weight="800" font-size="42" fill="#14201B">before your family takes it</text>
  <text x="72" y="384" font-family="Plus Jakarta Sans" font-size="24" fill="#4F5A54">NAFDAC checks, in English and Pidgin.</text>
  <g transform="translate(742 150) scale(0.92)">
    <rect width="250" height="290" rx="26" fill="#FFFFFF" stroke="#E1E5DF" stroke-width="3"/>
    <rect x="22" y="26" width="206" height="44" rx="22" fill="#E2F0E8"/>
    <circle cx="48" cy="48" r="8" fill="${GREEN}"/>
    <text x="66" y="56" font-family="Plus Jakarta Sans" font-weight="700" font-size="20" fill="${GREEN}">Registered</text>
    <rect x="22" y="94" width="160" height="16" rx="8" fill="#14201B"/>
    <rect x="22" y="128" width="206" height="10" rx="5" fill="#E1E5DF"/>
    <rect x="22" y="152" width="180" height="10" rx="5" fill="#E1E5DF"/>
    <rect x="22" y="176" width="196" height="10" rx="5" fill="#E1E5DF"/>
    <rect x="22" y="214" width="206" height="52" rx="14" fill="#F5F6F2"/>
    <circle cx="48" cy="240" r="15" fill="${GREEN}"/>
    <path d="M43 232 L55 240 L43 248 Z" fill="#FFFFFF"/>
    <rect x="74" y="236" width="130" height="8" rx="4" fill="#B8D9C8"/>
  </g>
</svg>`;

// A fictional product for screenshots. No real brand.
const samplePack = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440" viewBox="0 0 1080 1440">
  <defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3B4A43"/><stop offset="1" stop-color="#1E2824"/></linearGradient></defs>
  <rect width="1080" height="1440" fill="url(#bg)"/>
  <g transform="rotate(-3 540 720)">
    <rect x="150" y="300" width="780" height="860" rx="20" fill="#FFFFFF"/>
    <rect x="150" y="300" width="780" height="230" rx="20" fill="#1F7A8C"/>
    <rect x="150" y="490" width="780" height="40" fill="#1F7A8C"/>
    <text x="200" y="400" font-family="Plus Jakarta Sans" font-weight="800" font-size="76" fill="#FFFFFF">Paramol-K</text>
    <text x="200" y="470" font-family="Plus Jakarta Sans" font-weight="700" font-size="40" fill="#D7F0F4">Paracetamol 500 mg Tablets</text>
    <text x="200" y="620" font-family="Plus Jakarta Sans" font-size="34" fill="#14201B">Each tablet contains Paracetamol BP 500 mg</text>
    <text x="200" y="672" font-family="Plus Jakarta Sans" font-size="34" fill="#14201B">10 x 10 tablets</text>
    <line x1="200" y1="720" x2="880" y2="720" stroke="#D5DAD6" stroke-width="3"/>
    <text x="200" y="800" font-family="Plus Jakarta Sans" font-weight="700" font-size="38" fill="#14201B">NAFDAC REG. NO: A4-0000</text>
    <text x="200" y="870" font-family="Plus Jakarta Sans" font-weight="700" font-size="38" fill="#14201B">BATCH: PK25118</text>
    <text x="200" y="940" font-family="Plus Jakarta Sans" font-weight="700" font-size="38" fill="#14201B">MFG: 03/2025   EXP: 02/2028</text>
    <text x="200" y="1060" font-family="Plus Jakarta Sans" font-size="28" fill="#4F5A54">Store below 30°C. Keep out of reach of children.</text>
  </g>
</svg>`;

async function main() {
  const out = (p: string) => {
    mkdirSync(dirname(p), { recursive: true });
    return p;
  };
  writeFileSync(out(join(root, "app", "assets", "icon", "icon-1024.png")), await renderSvg(icon(1024), 1024));
  writeFileSync(out(join(root, "app", "assets", "icon", "icon-foreground-1024.png")), await renderSvg(foreground(1024), 1024));
  writeFileSync(out(join(root, "store-listing", "icon-512.png")), await renderSvg(icon(512), 512));
  writeFileSync(out(join(root, "store-listing", "feature-graphic-1024x500.png")), await renderSvg(feature, 1024));
  writeFileSync(out(join(root, "app", "assets", "images", "sample-pack.png")), await renderSvg(samplePack, 1080));
  writeFileSync(out(join(root, "site", "src", "icon.svg")), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="24" fill="${GREEN}"/><g transform="translate(11 11) scale(0.78)">${mark("#FFFFFF", 7)}</g></svg>`);
  console.log("brand assets written");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
