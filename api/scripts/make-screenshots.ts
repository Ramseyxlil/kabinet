// Builds the Play Store screenshots from the store renders in app/test/store_renders
// (same screens and sample data as the goldens). Every file is exactly 9:16:
//   phone      1080 x 1920 -> store-listing/phone-screenshots/   (screen laid out at 411 x 731 dp)
//   7-inch     1080 x 1920 -> store-listing/tablet-7/            (screen laid out at 600 x 1067 dp)
//   10-inch    1440 x 2560 -> store-listing/tablet-10/           (screen laid out at 800 x 1422 dp)
// Each has a brand caption band on top and the screen below it, scaled to fit.
//   cd app && flutter test --tags store --update-goldens && cd ../api && tsx scripts/make-screenshots.ts
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderSvg } from "../src/lib/sharecard.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const renders = join(root, "app", "test", "store_renders");

const devices: { name: string; out: string; w: number; h: number }[] = [
  { name: "phone", out: "phone-screenshots", w: 1080, h: 1920 },
  { name: "tablet-7", out: "tablet-7", w: 1080, h: 1920 },
  { name: "tablet-10", out: "tablet-10", w: 1440, h: 2560 },
];

const shots: [string, string, string][] = [
  ["01_welcome", "1-welcome", "Check every medicine before your family takes it"],
  ["09_verdict_green", "2-green-verdict", "A clear answer, with what was checked and for whom"],
  ["11_verdict_red", "3-red-verdict", "Red always says what to do now"],
  ["25_ask", "4-ask", "Ask Kabinet: answers only from the leaflet"],
  ["18_today", "5-today", "Reminders, refills and recall alerts"],
  ["34_family", "6-family-care", "Family Care: look after the people you love"],
  ["21_alerts", "7-alerts", "NAFDAC and WHO alerts that match your home"],
  ["61_today_dark", "8-dark", "Five languages, light or dark, no sign-up needed"],
];

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/'/g, "&apos;");

function wrap(text: string, max: number): string[] {
  const lines: string[] = [];
  let cur = "";
  for (const w of text.split(" ")) {
    if ((cur + " " + w).trim().length > max) {
      lines.push(cur.trim());
      cur = w;
    } else cur += " " + w;
  }
  lines.push(cur.trim());
  return lines;
}

/** Reads width and height from a PNG header. */
function pngSize(buf: Buffer): { w: number; h: number } {
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

async function main() {
  for (const d of devices) {
    const out = join(root, "store-listing", d.out);
    mkdirSync(out, { recursive: true });
    const k = d.w / 1080; // scale from the phone design
    const band = Math.round(d.h * 0.17);
    const bottom = Math.round(d.h * 0.035);
    const fontSize = Math.round(58 * k);
    for (const [render, name, caption] of shots) {
      const src = readFileSync(join(renders, d.name, `${render}.png`));
      const size = pngSize(src);
      const sh = d.h - band - bottom;
      const sw = Math.round((sh * size.w) / size.h);
      const x = Math.round((d.w - sw) / 2);
      const r = Math.round(36 * k);
      const lines = wrap(caption, 30);
      const lineH = Math.round(fontSize * 1.22);
      const top = Math.round(band / 2 - ((lines.length - 1) * lineH) / 2 + fontSize * 0.35);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${d.w}" height="${d.h}" viewBox="0 0 ${d.w} ${d.h}">
  <defs><clipPath id="screen"><rect x="${x}" y="${band}" width="${sw}" height="${sh}" rx="${r}"/></clipPath></defs>
  <rect width="${d.w}" height="${d.h}" fill="#0E6B4C"/>
  ${lines.map((l, i) => `<text x="${d.w / 2}" y="${top + i * lineH}" text-anchor="middle" font-family="Plus Jakarta Sans" font-weight="800" font-size="${fontSize}" fill="#FFFFFF">${esc(l)}</text>`).join("\n  ")}
  <image x="${x}" y="${band}" width="${sw}" height="${sh}" clip-path="url(#screen)" preserveAspectRatio="xMidYMid slice" href="data:image/png;base64,${src.toString("base64")}"/>
  <rect x="${x}" y="${band}" width="${sw}" height="${sh}" rx="${r}" fill="none" stroke="#0A4F38" stroke-width="${Math.max(2, Math.round(3 * k))}"/>
</svg>`;
      const png = await renderSvg(svg, d.w);
      const got = pngSize(png);
      if (got.w !== d.w || got.h !== d.h) throw new Error(`${d.out}/${name}.png is ${got.w} x ${got.h}, expected ${d.w} x ${d.h}`);
      writeFileSync(join(out, `${name}.png`), png);
      console.log(`wrote ${d.out}/${name}.png ${got.w} x ${got.h}`);
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
