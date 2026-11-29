// Bundles all functions into dist/index.js and assembles a deployable folder in .out/.
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// --local bundles the local dev entry (fakes first, then the normal functions). Never deployed.
const local = process.argv.includes("--local");
const out = join(root, ".out");
rmSync(join(root, "dist"), { recursive: true, force: true });
rmSync(out, { recursive: true, force: true });
await build({
  entryPoints: [join(root, "src", local ? "local.ts" : "index.ts")],
  outfile: join(root, "dist", "index.js"),
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  sourcemap: true,
  legalComments: "none",
  // Provided by the Functions worker at runtime.
  external: ["@azure/functions-core"],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: "warning",
});
mkdirSync(out, { recursive: true });
cpSync(join(root, "dist"), join(out, "dist"), { recursive: true });
cpSync(join(root, "host.json"), join(out, "host.json"));
writeFileSync(join(out, "package.json"), JSON.stringify({ name: "kabinet-functions", private: true, type: "module", main: "dist/index.js" }, null, 2));
console.log("functions bundle ready in .out/");
