// Exports the Kabinet doodle characters from the site (src/art.mjs) to standalone SVG files for
// the app, so the website and the app always use the same original drawings.
//   node site/tools/export-doodles.mjs
// Animation classes are dropped: the app animates whole characters with transform and opacity.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SYMBOLS } from "../src/art.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "..", "app", "assets", "doodles");
mkdirSync(out, { recursive: true });

const INK = "#14201B";
const S = `stroke="${INK}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"`;

function symbol(id) {
  const i = SYMBOLS.indexOf(`<symbol id="${id}"`);
  if (i < 0) throw new Error(`missing ${id}`);
  const s = SYMBOLS.slice(i, SYMBOLS.indexOf("</symbol>", i));
  const viewBox = /viewBox="([^"]+)"/.exec(s)[1];
  const body = s
    .slice(s.indexOf(">") + 1)
    .replace(/ class="[^"]*"/g, "")
    .replace(/ mask="[^"]*"/g, "")
    .trim();
  return { viewBox, body };
}

/** Replaces the mouth (the first path after the eyes) with another expression. */
function withMouth(body, mouth, extra = "") {
  const re = /(<g><ellipse[^>]*\/><ellipse[^>]*\/><\/g>\s*)<path d="[^"]+"([^>]*)\/>/;
  if (!re.test(body)) throw new Error("mouth not found");
  return body.replace(re, (_, eyes, rest) => `${eyes}<path d="${mouth}"${rest}/>${extra}`);
}

function svg(viewBox, body, pad = null) {
  const vb = pad ?? viewBox;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}">${body}</svg>\n`;
}

const files = {};
const pack = symbol("c-pack");
const bottle = symbol("c-bottle");
const phone = symbol("c-phone");
const heart = symbol("c-heart");

files["pack-happy"] = svg(pack.viewBox, pack.body);
// Thinking (amber): small level mouth and a question bubble.
files["pack-thinking"] = svg(
  "0 0 230 230",
  withMouth(pack.body, "M88 141 q12 -3 24 1", `<circle cx="196" cy="40" r="26" fill="#FCEFD8" ${S}/><path d="M188 32 q2 -10 10 -9 q9 2 7 10 q-2 6 -8 8 v6" fill="none" ${S}/><circle cx="197" cy="58" r="3.5" fill="${INK}"/><circle cx="170" cy="72" r="5" fill="#FCEFD8" ${S.replace('stroke-width="6"', 'stroke-width="4"')}/>`),
);
// Calm concern (red): soft brows and a gentle downward mouth. Small and secondary on screen.
files["pack-concerned"] = svg(pack.viewBox, withMouth(pack.body, "M88 146 q13 -6 26 0", `<path d="M72 100 q8 -7 16 -7 M131 99 q-8 -7 -16 -7" fill="none" ${S}/>`));
files["bottle"] = svg(bottle.viewBox, bottle.body);
files["bottle-thinking"] = svg(bottle.viewBox, withMouth(bottle.body, "M88 151 q12 -3 24 1"));
files["phone-search"] = svg(phone.viewBox, phone.body);
files["heart"] = svg(heart.viewBox, heart.body);

let total = 0;
for (const [name, content] of Object.entries(files)) {
  writeFileSync(join(out, `${name}.svg`), content);
  total += content.length;
  console.log(`${name}.svg ${content.length} bytes`);
}
console.log(`total ${(total / 1024).toFixed(1)} KB`);
