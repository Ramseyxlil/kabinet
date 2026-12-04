// Writes a .br and a .gz copy next to every text file in a built folder, so the API (@fastify/static,
// preCompressed) sends compressed files without compressing on each request. App Service on Linux
// does not compress for us. Usage: node scripts/precompress.mjs <dir> [...dirs]
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const TEXT = /\.(html|js|mjs|css|svg|json|txt|xml|webmanifest|map)$/;
let files = 0;
let before = 0;
let after = 0;
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (TEXT.test(name) && statSync(p).size > 1024) {
      const buf = readFileSync(p);
      const br = brotliCompressSync(buf, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: buf.length } });
      writeFileSync(`${p}.br`, br);
      writeFileSync(`${p}.gz`, gzipSync(buf, { level: 9 }));
      files++;
      before += buf.length;
      after += br.length;
    }
  }
}
for (const d of process.argv.slice(2)) walk(d);
console.log(`precompressed ${files} files: ${Math.round(before / 1024)} KB to ${Math.round(after / 1024)} KB (brotli)`);
