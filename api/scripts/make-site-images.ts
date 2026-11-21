// Renders the site's og-image (1200 x 630, from the hero art), favicon and apple-touch-icon.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderSvg } from "../src/lib/sharecard.js";
// @ts-expect-error plain JS module from the site package
import { heroStandalone } from "../../site/src/art.mjs";

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "site", "src", "img");
mkdirSync(out, { recursive: true });
const icon = readFileSync(join(out, "..", "icon.svg"), "utf8");
writeFileSync(join(out, "og-image.png"), await renderSvg(heroStandalone(), 1200));
writeFileSync(join(out, "favicon-32.png"), await renderSvg(icon, 32));
writeFileSync(join(out, "apple-touch-icon.png"), await renderSvg(icon.replace('rx="24"', 'rx="0"'), 180));
console.log("site images written");
