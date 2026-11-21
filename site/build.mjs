// Pre-renders the public site to site/dist. No framework, no trackers.
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SITE, landing, privacy, terms, deleteAccount, notFound } from "./src/content.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const out = join(root, "dist");
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "assets", "fonts"), { recursive: true });

const logo = `<svg class="logo" viewBox="0 0 48 48" aria-hidden="true"><rect width="48" height="48" rx="12" fill="#0E6B4C"/><path d="M14 8h20a3 3 0 0 1 3 3v26a3 3 0 0 1-3 3H14a3 3 0 0 1-3-3V11a3 3 0 0 1 3-3z" fill="none" stroke="#fff" stroke-width="2.6"/><path d="M11 24h26" stroke="#fff" stroke-width="2.6"/><path d="M17 34.5l4 4 9-9" fill="none" stroke="#fff" stroke-width="0"/><path d="M18.5 15.5l3.5 3.5 7.5-7.5" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><circle cx="24" cy="31" r="2" fill="#fff"/></svg>`;

function page({ title, description, body, path, scripts = [] }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<meta name="theme-color" content="#0E6B4C">
<link rel="canonical" href="${path}">
<link rel="icon" href="/assets/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/assets/site.css">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:type" content="website">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top"><div class="wrap top-row"><a class="brand" href="/" aria-label="Kabinet home">${logo}<span>Kabinet</span></a><nav aria-label="Main"><a href="/privacy">Privacy</a><a href="/terms">Terms</a></nav></div></header>
<main id="main">${body}</main>
<footer class="foot"><div class="wrap foot-row">
<p class="disclaimer-small">${SITE.disclaimer}</p>
<nav aria-label="Footer"><a href="/privacy">Privacy policy</a><a href="/terms">Terms</a><a href="/delete-account">Delete account</a></nav>
<p class="small">Kabinet by ${SITE.owner}. Published on Google Play as ${SITE.developer}. Contact: ${SITE.contact}</p>
</div></footer>
${scripts.map((s) => `<script src="${s}" defer></script>`).join("\n")}
</body>
</html>`;
}

const pages = [
  { file: "index.html", path: "/", title: "Kabinet: check every medicine before your family takes it", description: "Snap a medicine pack. Kabinet checks NAFDAC registration, alerts, expiry and clashes for the person taking it, then explains it in English or Pidgin.", body: landing() },
  { file: "privacy.html", path: "/privacy", title: "Privacy policy | Kabinet", description: "How Kabinet collects, uses and protects your data.", body: privacy() },
  { file: "terms.html", path: "/terms", title: "Terms of use | Kabinet", description: "Terms of use and medical disclaimer for Kabinet.", body: terms() },
  { file: "delete-account.html", path: "/delete-account", title: "Delete your account | Kabinet", description: "Request deletion of your Kabinet account and data.", body: deleteAccount(), scripts: ["/assets/delete.js"] },
  { file: "404.html", path: "/404", title: "Not found | Kabinet", description: "Page not found.", body: notFound() },
];

for (const p of pages) {
  const html = page(p);
  if (/—/.test(html)) throw new Error(`${p.file} contains an em dash`);
  writeFileSync(join(out, p.file), html);
}

cpSync(join(root, "src", "site.css"), join(out, "assets", "site.css"));
cpSync(join(root, "src", "delete.js"), join(out, "assets", "delete.js"));
writeFileSync(join(out, "assets", "icon.svg"), logo.replace('class="logo" ', 'xmlns="http://www.w3.org/2000/svg" '));
for (const w of ["Regular", "SemiBold", "Bold", "ExtraBold"]) cpSync(join(root, "..", "api", "assets", "fonts", `PlusJakartaSans-${w}.ttf`), join(out, "assets", "fonts", `PlusJakartaSans-${w}.ttf`));
writeFileSync(join(out, "robots.txt"), "User-agent: *\nAllow: /\nDisallow: /admin/\nDisallow: /api/\n");
console.log(`site built: ${pages.length} pages`);
