// Entry point of the API in the local dev stack (docker compose). Same app as production, with
// every cloud client replaced by a local fake (see local.ts).
import { createReadStream, existsSync } from "node:fs";
import { join, normalize } from "node:path";
import { buildApp } from "../app.js";
import { env } from "../lib/config.js";
import { runMigrations } from "../lib/migrate.js";
import { ensureLocalDatabase, installLocalFakes, seedLocalData } from "./local.js";

async function main() {
  const mailbox = installLocalFakes();
  await ensureLocalDatabase();
  const applied = await runMigrations();
  console.log(JSON.stringify({ local: true, msg: "migrations", applied }));
  await seedLocalData();

  const app = await buildApp({ logger: true, staticRoot: env.staticRoot || undefined });
  const blobRoot = process.env.LOCAL_BLOB_DIR ?? join(process.cwd(), "dev", ".data", "blobs");

  // Short-lived read URLs from the local blob store point here.
  app.get("/dev-blob/*", async (req, reply) => {
    const rel = normalize(decodeURIComponent((req.params as { "*": string })["*"]));
    if (rel.startsWith("..")) return reply.code(400).send();
    const file = join(blobRoot, rel);
    if (!existsSync(file)) return reply.code(404).send();
    return reply.send(createReadStream(file));
  });
  // Emails the stack would have sent (sign-in codes are also printed to the log).
  app.get("/dev-mail", async () => mailbox.sent.slice(-50).reverse());

  await app.listen({ port: env.port, host: "0.0.0.0" });
  console.log(JSON.stringify({ local: true, msg: "ready", api: `http://localhost:${env.port}`, missionControl: "http://localhost:5173/admin/" }));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
