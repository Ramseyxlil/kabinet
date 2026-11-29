// Bundles the local Functions runner: the Function App's code with "@azure/functions" and
// "durable-functions" replaced by the small shims next to this file. Output: dev/functions-runner/dist/main.mjs
import { build } from "esbuild";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: [join(here, "main.ts")],
  outfile: join(here, "dist", "main.mjs"),
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  sourcemap: true,
  legalComments: "none",
  alias: { "@azure/functions": join(here, "functions-shim.ts"), "durable-functions": join(here, "durable-shim.ts") },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: "warning",
});
console.log("local Functions runner bundle ready in dev/functions-runner/dist/");
