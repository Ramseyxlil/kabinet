import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import type { Verdict } from "./verdict.js";

// Share cards carry no personal or health details: product, verdict line, expiry, install link.

const here = dirname(fileURLToPath(import.meta.url));
function asset(rel: string): Buffer {
  for (const base of [join(here, "assets"), join(here, "..", "..", "assets"), join(here, "..", "assets")]) {
    try {
      return readFileSync(join(base, rel));
    } catch {
      /* try next */
    }
  }
  throw new Error(`asset not found: ${rel}`);
}

let ready: Promise<void> | undefined;
let fonts: Uint8Array[] = [];
async function init(): Promise<void> {
  ready ??= (async () => {
    let wasm: Buffer;
    try {
      wasm = asset("resvg.wasm");
    } catch {
      wasm = readFileSync(join(dirname(fileURLToPath(import.meta.resolve("@resvg/resvg-wasm"))), "index_bg.wasm"));
    }
    await initWasm(wasm);
    fonts = ["fonts/PlusJakartaSans-Regular.ttf", "fonts/PlusJakartaSans-Bold.ttf", "fonts/PlusJakartaSans-ExtraBold.ttf"].map((f) => new Uint8Array(asset(f)));
  })();
  return ready;
}

/** Renders an SVG string to PNG using the bundled Plus Jakarta Sans fonts. */
export async function renderSvg(svg: string, width?: number): Promise<Buffer> {
  await init();
  const r = new Resvg(svg, {
    font: { fontBuffers: fonts, defaultFontFamily: "Plus Jakarta Sans", loadSystemFonts: false },
    fitTo: width ? { mode: "width", value: width } : { mode: "original" },
  });
  return Buffer.from(r.render().asPng());
}

const esc = (s: string) => s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);

function wrap(text: string, max: number, lines: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const w of text.split(/\s+/)) {
    if ((cur + " " + w).trim().length > max) {
      out.push(cur.trim());
      cur = w;
    } else cur += ` ${w}`;
  }
  if (cur.trim()) out.push(cur.trim());
  if (out.length > lines) {
    out.length = lines;
    out[lines - 1] = `${out[lines - 1]!.slice(0, max - 1)}…`;
  }
  return out;
}

const COLORS: Record<Verdict, { fg: string; bg: string; label: string }> = {
  green: { fg: "#0E6B4C", bg: "#E2F0E8", label: "Checked: registered and in date" },
  amber: { fg: "#7A4A00", bg: "#FCEFD8", label: "Could not confirm. Ask a pharmacist" },
  red: { fg: "#A11A1A", bg: "#FBE6E4", label: "Warning. Talk to a pharmacist today" },
};

export function shareCardSvg(o: { productName: string; verdict: Verdict; expiry: string | null; installUrl: string }): string {
  const c = COLORS[o.verdict];
  const name = wrap(o.productName, 22, 2);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080" viewBox="0 0 1080 1080">
  <rect width="1080" height="1080" fill="#F5F6F2"/>
  <rect x="60" y="60" width="960" height="960" rx="48" fill="#FFFFFF" stroke="#E1E5DF" stroke-width="4"/>
  <g transform="translate(120,130)">
    <rect width="88" height="88" rx="22" fill="#0E6B4C"/>
    <path d="M24 46 l14 14 l28 -30" fill="none" stroke="#FFFFFF" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>
    <text x="116" y="62" font-family="Plus Jakarta Sans" font-weight="800" font-size="52" fill="#14201B">Kabinet</text>
  </g>
  ${name.map((l, i) => `<text x="120" y="${380 + i * 84}" font-family="Plus Jakarta Sans" font-weight="800" font-size="72" fill="#14201B">${esc(l)}</text>`).join("\n  ")}
  <rect x="120" y="${410 + name.length * 84}" width="840" height="120" rx="28" fill="${c.bg}"/>
  <circle cx="180" cy="${470 + name.length * 84}" r="18" fill="${c.fg}"/>
  <text x="220" y="${484 + name.length * 84}" font-family="Plus Jakarta Sans" font-weight="700" font-size="40" fill="${c.fg}">${esc(c.label)}</text>
  ${o.expiry ? `<text x="120" y="${620 + name.length * 84}" font-family="Plus Jakarta Sans" font-size="40" fill="#4F5A54">Expiry on pack: ${esc(o.expiry)}</text>` : ""}
  <text x="120" y="900" font-family="Plus Jakarta Sans" font-weight="700" font-size="36" fill="#14201B">Check your family's medicines too</text>
  <text x="120" y="952" font-family="Plus Jakarta Sans" font-size="32" fill="#0E6B4C">${esc(o.installUrl.replace(/^https?:\/\//, ""))}</text>
</svg>`;
}

export async function renderShareCard(o: Parameters<typeof shareCardSvg>[0]): Promise<Buffer> {
  return renderSvg(shareCardSvg(o));
}
