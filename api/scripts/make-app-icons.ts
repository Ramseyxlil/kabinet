// Renders the three Kabinet app icons (Classic, Doodle, Night) for Android: adaptive foreground
// and background, a monochrome layer for themed icons (Android 13+), round and legacy PNGs for
// every density, previews for Settings, and the 512 x 512 Play icon from Classic.
// Art sits inside the 66 dp safe zone of the 108 dp adaptive canvas.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderSvg } from "../src/lib/sharecard.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const res = join(root, "app", "android", "app", "src", "main", "res");

type Icon = { id: string; bg: string; fg: (mono: boolean) => string };

const classic: Icon = {
  id: "classic",
  bg: "#1F8A5B",
  fg: (mono) => {
    const white = mono ? "#000" : "#FFFFFF";
    const check = mono ? "#FFF" : "#1F8A5B";
    return `<rect x="40" y="36" width="28" height="10" rx="3" fill="${white}"/>
<rect x="36" y="43" width="36" height="35" rx="6" fill="${white}"/>
<path d="M45 61 l6.5 6.5 l12 -13" fill="none" stroke="${check}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`;
  },
};

const doodle: Icon = {
  id: "doodle",
  bg: "#FFF4DC",
  fg: (mono) => {
    const ink = "#1F2A44";
    const body = mono ? "#000" : "#FFD166";
    const line = mono ? "#000" : ink;
    const face = mono ? "#FFF" : ink;
    const badge = mono ? "#000" : "#1F8A5B";
    return `<rect x="41" y="35" width="24" height="9" rx="3" fill="${body}" stroke="${line}" stroke-width="3"/>
<rect x="36" y="42" width="34" height="36" rx="8" fill="${body}" stroke="${line}" stroke-width="3.5"/>
<circle cx="47" cy="56" r="2.6" fill="${face}"/>
<circle cx="59" cy="56" r="2.6" fill="${face}"/>
<path d="M47.5 64 q5.5 5 11 0" fill="none" stroke="${face}" stroke-width="2.8" stroke-linecap="round"/>
<circle cx="70" cy="40" r="7.5" fill="${badge}" stroke="${mono ? "#000" : "#FFF4DC"}" stroke-width="2"/>
<path d="M70 36 v8 M66 40 h8" stroke="#FFF" stroke-width="2.6" stroke-linecap="round"/>`;
  },
};

const night: Icon = {
  id: "night",
  bg: "#12203A",
  fg: (mono) => {
    const c = mono ? "#000" : "#3DDC97";
    return `<path d="M54 33 L73 40.5 V55 C73 66.5 65 74.5 54 79 C43 74.5 35 66.5 35 55 V40.5 Z" fill="none" stroke="${c}" stroke-width="4.5" stroke-linejoin="round"/>
<path d="M45.5 56 l6 6 l11.5 -12.5" fill="none" stroke="${c}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>`;
  },
};

const ICONS = [classic, doodle, night];
const svg = (w: number, inner: string, bg?: string, shape: "full" | "square" | "round" = "full") => {
  const clip = shape === "round" ? `<clipPath id="c"><circle cx="54" cy="54" r="54"/></clipPath>` : shape === "square" ? `<clipPath id="c"><rect width="108" height="108" rx="22"/></clipPath>` : "";
  const g = shape === "full" ? "" : ` clip-path="url(#c)"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${w}" viewBox="0 0 108 108"><defs>${clip}</defs><g${g}>${bg ? `<rect width="108" height="108" fill="${bg}"/>` : ""}${inner}</g></svg>`;
};
// Legacy icons show the art a little larger, since there is no adaptive mask cropping it.
const legacy = (i: Icon) => `<g transform="translate(54 54) scale(1.25) translate(-54 -54)">${i.fg(false)}</g>`;

const DENS: Record<string, number> = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };

for (const i of ICONS) {
  const name = `ic_${i.id}`;
  for (const [d, k] of Object.entries(DENS)) {
    const drawable = join(res, `drawable-${d}`);
    const mipmap = join(res, `mipmap-${d}`);
    mkdirSync(drawable, { recursive: true });
    mkdirSync(mipmap, { recursive: true });
    writeFileSync(join(drawable, `${name}_foreground.png`), await renderSvg(svg(108 * k, i.fg(false)), Math.round(108 * k)));
    // Monochrome: the system tints this one colour; transparent elsewhere.
    writeFileSync(join(drawable, `${name}_monochrome.png`), await renderSvg(svg(108 * k, i.fg(true).replaceAll('fill="#FFF"', 'fill="none"').replaceAll("#000", "#FFFFFF")), Math.round(108 * k)));
    writeFileSync(join(mipmap, `${name}.png`), await renderSvg(svg(48 * k, legacy(i), i.bg, "square"), Math.round(48 * k)));
    writeFileSync(join(mipmap, `${name}_round.png`), await renderSvg(svg(48 * k, legacy(i), i.bg, "round"), Math.round(48 * k)));
  }
  const any = join(res, "mipmap-anydpi-v26");
  mkdirSync(any, { recursive: true });
  const adaptive = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/${name}_background"/>
    <foreground android:drawable="@drawable/${name}_foreground"/>
    <monochrome android:drawable="@drawable/${name}_monochrome"/>
</adaptive-icon>
`;
  writeFileSync(join(any, `${name}.xml`), adaptive);
  writeFileSync(join(any, `${name}_round.xml`), adaptive);
  // Settings previews (rounded square, 192 px) bundled with the app.
  const assets = join(root, "app", "assets", "icons");
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(assets, `${i.id}.png`), await renderSvg(svg(192, i.fg(false), i.bg, "square"), 192));
}

writeFileSync(
  join(res, "values", "icon_colors.xml"),
  `<?xml version="1.0" encoding="utf-8"?>
<resources>
${ICONS.map((i) => `    <color name="ic_${i.id}_background">${i.bg}</color>`).join("\n")}
</resources>
`,
);

// Play Store icon: Classic, full bleed (Play applies its own mask).
mkdirSync(join(root, "store-listing"), { recursive: true });
writeFileSync(join(root, "store-listing", "icon-512.png"), await renderSvg(svg(512, classic.fg(false), classic.bg), 512));
console.log("app icons written");
