import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp } from "./app.js";
import { env } from "./lib/config.js";
import { runMigrations } from "./lib/migrate.js";

const here = dirname(fileURLToPath(import.meta.url));

async function main() {
  if (env.sqlServer) {
    try {
      const applied = await runMigrations();
      console.log(JSON.stringify({ msg: "migrations", applied }));
    } catch (e) {
      // Keep serving the site and health check; database routes will report errors.
      console.error("migration failed", e);
    }
  }
  const app = await buildApp({ logger: true, staticRoot: env.staticRoot || join(here, "public") });
  await app.listen({ port: env.port, host: "0.0.0.0" });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
