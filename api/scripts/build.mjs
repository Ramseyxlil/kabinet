// Bundles the API into dist/server.js and assembles the deploy folder:
//   dist/server.js, dist/package.json, dist/migrations, dist/assets (fonts, resvg.wasm),
//   dist/public/site (from site/dist) and dist/public/admin (from admin/dist).
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const out = join(root, "dist");
const require = createRequire(import.meta.url);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

await build({
  entryPoints: [join(root, "src", "server.ts")],
  outfile: join(out, "server.js"),
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  sourcemap: true,
  legalComments: "none",
  // Some dependencies still call require(); give the ESM bundle one.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: "warning",
});

cpSync(join(root, "prisma", "migrations"), join(out, "migrations"), { recursive: true });
cpSync(join(root, "assets"), join(out, "assets"), { recursive: true });
cpSync(join(dirname(require.resolve("@resvg/resvg-wasm")), "index_bg.wasm"), join(out, "assets", "resvg.wasm"));

for (const [name, src] of [
  ["site", join(root, "..", "site", "dist")],
  ["admin", join(root, "..", "admin", "dist")],
]) {
  if (existsSync(src)) cpSync(src, join(out, "public", name), { recursive: true });
  else console.warn(`warning: ${src} not built; /${name === "site" ? "" : name} will not be served`);
}

writeFileSync(join(out, "package.json"), JSON.stringify({ name: "kabinet-api", private: true, type: "module", main: "server.js", scripts: { start: "node server.js" } }, null, 2));
console.log("api bundle ready in dist/");
