// Builds Play Store phone screenshots from the golden renders in app/test/goldens.
// Each is 1080 x 2280: a brand caption band on top, then the 1080 x 1920 screen.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderSvg } from "../src/lib/sharecard.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const goldens = join(root, "app", "test", "goldens");
const out = join(root, "store-listing", "phone-screenshots");
mkdirSync(out, { recursive: true });

const shots: [string, string, string][] = [
  ["01_welcome", "1-welcome", "Check every medicine before your family takes it"],
  ["04_snap_front", "2-snap", "Snap the pack. No sign-up needed"],
  ["06_confirm", "3-confirm", "You check what we read"],
  ["09_verdict_green", "4-green-verdict", "A clear answer, with the reasons"],
  ["12_how_to_take", "5-how-to-take", "Hear how to take it, in English or Pidgin"],
  ["18_today", "6-today", "Reminders and check-ins for the whole family"],
  ["19_cabinet", "7-cabinet", "Your family's medicine cabinet"],
  ["22_alert_detail", "8-alert", "Know when NAFDAC issues an alert for your pack"],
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

async function main() {
  for (const [golden, name, caption] of shots) {
    const png = readFileSync(join(goldens, `${golden}.png`)).toString("base64");
    const lines = wrap(caption, 26);
    const top = lines.length === 1 ? 205 : 160;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1080" height="2280" viewBox="0 0 1080 2280">
  <rect width="1080" height="2280" fill="#0E6B4C"/>
  ${lines.map((l, i) => `<text x="540" y="${top + i * 82}" text-anchor="middle" font-family="Plus Jakarta Sans" font-weight="800" font-size="66" fill="#FFFFFF">${esc(l)}</text>`).join("\n  ")}
  <image x="0" y="360" width="1080" height="1920" href="data:image/png;base64,${png}"/>
</svg>`;
    writeFileSync(join(out, `${name}.png`), await renderSvg(svg, 1080));
    console.log(`wrote ${name}.png`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
