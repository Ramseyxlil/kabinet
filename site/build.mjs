// Pre-renders the public site to site/dist. No framework, no trackers, no third-party requests.
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SITE, privacy, terms, deleteAccount, notFound, clinic, join as joinPage } from "./src/content.mjs";
import { landing } from "./src/landing.mjs";
import { SYMBOLS, A11Y_ICON } from "./src/art.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const out = join(root, "dist");
// Inlined into every page: one stylesheet and the tiny preference script, so first paint waits on no extra request.
const CSS = readFileSync(join(root, "src", "site.css"), "utf8").trim();
const PREFS = readFileSync(join(root, "src", "prefs.js"), "utf8").trim();
const BASE = process.env.SITE_BASE ?? "http://localhost:8080";
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "assets", "fonts"), { recursive: true });

const logo = `<img class="logo" src="/assets/icon.svg" alt="" width="36" height="36">`;

const a11yDialog = `
<button type="button" class="a11y-fab" id="a11y-open" aria-haspopup="dialog" aria-controls="a11y-dialog" aria-label="Accessibility options">${A11Y_ICON}</button>
<div class="a11y-backdrop" id="a11y-backdrop" hidden></div>
<div class="a11y-dialog" id="a11y-dialog" role="dialog" aria-modal="true" aria-labelledby="a11y-title" hidden>
  <div class="a11y-head">
    <h2 id="a11y-title">Accessibility</h2>
    <button type="button" class="icon-btn" id="a11y-close" aria-label="Close accessibility options"><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg></button>
  </div>
  <fieldset class="a11y-group">
    <legend>Text size</legend>
    <div class="seg" role="group" aria-label="Text size">
      <button type="button" data-size="100" aria-pressed="true">100%</button>
      <button type="button" data-size="125" aria-pressed="false">125%</button>
      <button type="button" data-size="150" aria-pressed="false">150%</button>
      <button type="button" data-size="200" aria-pressed="false">200%</button>
    </div>
  </fieldset>
  <div class="a11y-switches">
    <button type="button" role="switch" aria-checked="false" data-pref="contrast"><span>High contrast</span><span class="sw" aria-hidden="true"></span></button>
    <button type="button" role="switch" aria-checked="false" data-pref="still"><span>Stop animations</span><span class="sw" aria-hidden="true"></span></button>
    <button type="button" role="switch" aria-checked="false" data-pref="dyslexia"><span>Dyslexia-friendly spacing</span><span class="sw" aria-hidden="true"></span></button>
    <button type="button" role="switch" aria-checked="false" data-pref="underline"><span>Underline links</span><span class="sw" aria-hidden="true"></span></button>
    <button type="button" role="switch" aria-checked="false" data-pref="focus"><span>Bigger focus outline</span><span class="sw" aria-hidden="true"></span></button>
  </div>
  <fieldset class="a11y-group">
    <legend>Read this page aloud</legend>
    <div class="seg" role="group" aria-label="Read aloud controls">
      <button type="button" id="tts-play" aria-pressed="false">Play</button>
      <button type="button" id="tts-pause" aria-pressed="false">Pause</button>
      <button type="button" id="tts-stop">Stop</button>
    </div>
    <p class="small" id="tts-status" role="status" aria-live="polite"></p>
  </fieldset>
  <button type="button" class="btn btn-ghost" id="a11y-reset">Reset all</button>
</div>`;

function page({ title, description, body, path, scripts = [], animated = false }) {
  const url = `${BASE}${path === "/" ? "/" : path}`;
  return `<!doctype html>
<html lang="en-NG" class="${animated ? "animated" : "calm"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<meta name="theme-color" content="#0E6B4C">
<link rel="canonical" href="${url}">
<link rel="icon" href="/assets/icon.svg" type="image/svg+xml">
<link rel="icon" href="/assets/favicon-32.png" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">
<link rel="preload" href="/assets/fonts/PlusJakartaSans-ExtraBold.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/assets/fonts/PlusJakartaSans-Regular.woff2" as="font" type="font/woff2" crossorigin>
<style>${CSS}</style>
<meta property="og:type" content="website">
<meta property="og:site_name" content="Kabinet">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${BASE}/assets/og-image.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Kabinet characters around a phone showing a green check">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
<meta name="twitter:image" content="${BASE}/assets/og-image.png">
<script>${PREFS}</script>
</head>
<body>
${SYMBOLS}
<a class="skip" href="#main">Skip to content</a>
<header class="top">
  <div class="wrap top-row">
    <a class="brand" href="/" aria-label="Kabinet home">${logo}<span aria-hidden="true">Kabinet</span></a>
    <nav aria-label="Main" class="top-nav">
      <a href="/privacy">Privacy</a>
      <a href="/terms">Terms</a>
      ${animated ? `<button type="button" class="pause-btn" id="pause-anim" aria-pressed="false">Pause animations</button>` : ""}
    </nav>
  </div>
</header>
<main id="main" tabindex="-1">${body}</main>
<footer class="foot">
  <div class="wrap foot-grid">
    <p class="disclaimer">${SITE.disclaimer}</p>
    <nav aria-label="Footer" class="foot-nav"><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/delete-account">Delete account</a></nav>
    <p><a href="mailto:${SITE.contact}">${SITE.contact}</a></p>
    <p class="small">${SITE.credit}.${SITE.source ? ` <a href="${SITE.source}">Source code</a> (AGPL-3.0).` : ""}</p>
  </div>
</footer>
${a11yDialog}
<script src="/assets/site.js" defer></script>
${scripts.map((s) => `<script src="${s}" defer></script>`).join("\n")}
</body>
</html>`;
}

const pages = [
  { file: "index.html", path: "/", animated: true, title: "Kabinet: check every medicine before your family takes it", description: "Snap a medicine pack. Kabinet checks it with NAFDAC and against the person taking it, then explains how to take it in English or Pidgin.", body: landing() },
  { file: "privacy.html", path: "/privacy", title: "Privacy policy | Kabinet", description: "How Kabinet collects, uses and protects your data.", body: privacy() },
  { file: "terms.html", path: "/terms", title: "Terms of use | Kabinet", description: "Terms of use and medical disclaimer for Kabinet.", body: terms() },
  { file: "delete-account.html", path: "/delete-account", title: "Delete your account | Kabinet", description: "Request deletion of your Kabinet account and data.", body: deleteAccount(), scripts: ["/assets/delete.js"] },
  { file: "clinic.html", path: "/clinic", title: "Doctor visit card | Kabinet", description: "A read-only doctor visit card shared from Kabinet.", body: clinic(), scripts: ["/assets/clinic.js"] },
  { file: "join.html", path: "/join", title: "Join a family | Kabinet", description: "Join a family on Kabinet.", body: joinPage(), scripts: ["/assets/join.js"] },
  { file: "404.html", path: "/404", title: "Not found | Kabinet", description: "Page not found.", body: notFound() },
];

// Content Security Policy: every inline <script> and <style> is allowed by its SHA-256 hash, per page.
// The API reads csp.json and sends each page a policy listing exactly its own hashes.
const sha = (text) => `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;
const inlineHashes = (html, tag) => [...html.matchAll(new RegExp(`<${tag}(\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "g"))].filter((m) => !/\ssrc=/.test(m[1] ?? "")).map((m) => sha(m[2]));
const csp = {};

for (const p of pages) {
  const html = page(p);
  if (/\sstyle="/.test(html)) throw new Error(`${p.file} has a style attribute; use a class so the policy can forbid inline style attributes`);
  if (/\son[a-z]+="/.test(html)) throw new Error(`${p.file} has an inline event handler`);
  csp[p.file] = { script: inlineHashes(html, "script"), style: inlineHashes(html, "style") };
  if (/\u2014/.test(html)) throw new Error(`${p.file} contains an em dash`);
  if (/\[[A-Z][A-Z _]{3,}\]/.test(html)) throw new Error(`${p.file} contains a placeholder`);
  if ((html.match(/<h1[\s>]/g) ?? []).length !== 1) throw new Error(`${p.file} must have exactly one h1`);
  writeFileSync(join(out, p.file), html);
}

writeFileSync(join(out, "csp.json"), JSON.stringify(csp, null, 1) + "\n");

for (const f of ["site.js", "delete.js", "clinic.js", "join.js", "icon.svg"]) cpSync(join(root, "src", f), join(out, "assets", f));
for (const w of ["Regular", "SemiBold", "Bold", "ExtraBold"]) cpSync(join(root, "src", "fonts", `PlusJakartaSans-${w}.woff2`), join(out, "assets", "fonts", `PlusJakartaSans-${w}.woff2`));
for (const f of ["og-image.png", "favicon-32.png", "apple-touch-icon.png"]) {
  try {
    cpSync(join(root, "src", "img", f), join(out, "assets", f));
  } catch {
    console.warn(`missing ${f}: run pnpm --filter @kabinet/api exec tsx scripts/make-site-images.ts`);
  }
}
writeFileSync(join(out, "robots.txt"), "User-agent: *\nAllow: /\nDisallow: /admin/\nDisallow: /api/\nDisallow: /approve/\nDisallow: /clinic\nDisallow: /join\n");
const kb = (f) => readFileSync(join(out, f)).length;
const landingWeight = kb("index.html") + kb("assets/site.js") + kb("assets/icon.svg") + kb("assets/fonts/PlusJakartaSans-Regular.woff2") + kb("assets/fonts/PlusJakartaSans-ExtraBold.woff2") + kb("assets/fonts/PlusJakartaSans-Bold.woff2");
console.log(`site built: ${pages.length} pages; landing weight ${(landingWeight / 1024).toFixed(1)} KB`);
if (landingWeight > 250 * 1024) throw new Error("landing page is over 250 KB");
