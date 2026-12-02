import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp } from "./app.js";
import { env } from "./lib/config.js";
import { runMigrations } from "./lib/migrate.js";
import { telemetry } from "./lib/telemetry.js";
import { db } from "./lib/db.js";
import { seedTranslations } from "./routes/translations.js";

const here = dirname(fileURLToPath(import.meta.url));

async function main() {
  if (env.sqlServer) {
    try {
      const applied = await runMigrations();
      console.log(JSON.stringify({ msg: "migrations", applied }));
      // Yoruba, Hausa and Igbo drafts for the review queue (new keys only; approved text is kept).
      seedTranslations(db()).then((r) => console.log(JSON.stringify({ msg: "translations seeded", ...r }))).catch((e) => console.error("translation seed failed", e));
    } catch (e) {
      // Keep serving the site and health check; database routes will report errors.
      console.error("migration failed", e);
    }
  }
  const app = await buildApp({ logger: true, staticRoot: env.staticRoot || join(here, "public") });
  await app.listen({ port: env.port, host: "0.0.0.0" });
  telemetry().trace("web app started", 1);
  // App Service sends SIGTERM before it stops or recycles an instance: send what is queued first.
  for (const sig of ["SIGTERM", "SIGINT"] as const) {
    process.once(sig, () => {
      void Promise.race([telemetry().close(), new Promise((r) => setTimeout(r, 8000))])
        .then(() => app.close())
        .finally(() => process.exit(0));
    });
  }
}

main().catch(async (e) => {
  console.error(e);
  telemetry().exception(e);
  await telemetry().close();
  process.exit(1);
});
