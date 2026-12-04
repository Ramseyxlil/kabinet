// The public site, pre-rendered by Astro to site/dist. No framework code reaches the browser, no
// trackers, no third-party requests. After the build, the integration below checks every page,
// writes csp.json (the API sends each page a policy listing its own inline hashes) and copies assets.
import { defineConfig } from "astro/config";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));

const sha = (text) => `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;
const inlineHashes = (html, tag) => [...html.matchAll(new RegExp(`<${tag}(\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "g"))].filter((m) => !/\ssrc=/.test(m[1] ?? "")).map((m) => sha(m[2]));

function kabinetSite() {
  return {
    name: "kabinet-site",
    hooks: {
      "astro:build:done": ({ dir }) => {
        const out = fileURLToPath(dir);
        const csp = {};
        const pages = readdirSync(out).filter((f) => f.endsWith(".html"));
        for (const file of pages) {
          const html = readFileSync(join(out, file), "utf8");
          if (/\sstyle="/.test(html)) throw new Error(`${file} has a style attribute; use a class so the policy can forbid inline style attributes`);
          if (/\son[a-z]+="/.test(html)) throw new Error(`${file} has an inline event handler`);
          if (/—/.test(html)) throw new Error(`${file} contains an em dash`);
          if (/\[[A-Z][A-Z _]{3,}\]/.test(html)) throw new Error(`${file} contains a placeholder`);
          if ((html.match(/<h1[\s>]/g) ?? []).length !== 1) throw new Error(`${file} must have exactly one h1`);
          if (/<script(?![^>]*\ssrc=)[^>]*type="module"/.test(html)) throw new Error(`${file} ships framework code`);
          csp[file] = { script: inlineHashes(html, "script"), style: inlineHashes(html, "style") };
          if (!csp[file].style.length || !csp[file].script.length) throw new Error(`${file}: the inline style and script were not hashed, so the policy would block them`);
        }
        writeFileSync(join(out, "csp.json"), JSON.stringify(csp, null, 1) + "\n");
        mkdirSync(join(out, "assets", "fonts"), { recursive: true });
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
        const size = (f) => readFileSync(join(out, f)).length;
        const landing = size("index.html") + size("assets/site.js") + size("assets/icon.svg") + ["Regular", "ExtraBold", "Bold"].reduce((n, w) => n + size(`assets/fonts/PlusJakartaSans-${w}.woff2`), 0);
        const js = ["site.js", "delete.js", "clinic.js", "join.js"].reduce((n, f) => n + size(`assets/${f}`), 0);
        console.log(`site built: ${pages.length} pages; landing weight ${(landing / 1024).toFixed(1)} KB; all page JS ${(js / 1024).toFixed(1)} KB`);
        if (landing > 250 * 1024) throw new Error("landing page is over 250 KB");
        if (js > 100 * 1024) throw new Error("the site's JavaScript is over 100 KB");
      },
    },
  };
}

export default defineConfig({
  outDir: "dist",
  publicDir: "public",
  build: { format: "file", inlineStylesheets: "never" },
  compressHTML: true,
  devToolbar: { enabled: false },
  integrations: [kabinetSite()],
});
