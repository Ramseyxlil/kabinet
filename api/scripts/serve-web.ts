// Serves the built site through the real API server, so tests see the production headers
// (Content Security Policy included). No database or Azure access is needed for the site pages.
//   pnpm --filter @kabinet/site build && tsx api/scripts/serve-web.ts      (PORT, default 4180)
import { cpSync, existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp } from "../src/app.js";

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, "..", "..", "site", "dist");
if (!existsSync(join(site, "csp.json"))) throw new Error("build the site first: pnpm --filter @kabinet/site build");
const root = mkdtempSync(join(tmpdir(), "kabinet-web-"));
cpSync(site, join(root, "site"), { recursive: true });
// The admin SPA too, when built, so its Playwright and axe tests run against production headers.
const admin = join(here, "..", "..", "admin", "dist");
if (existsSync(join(admin, "index.html"))) cpSync(admin, join(root, "admin"), { recursive: true });
const port = Number(process.env.PORT ?? 4180);
const app = await buildApp({ staticRoot: root });
await app.listen({ port, host: "127.0.0.1" });
console.log(`site with production headers on http://127.0.0.1:${port}`);
