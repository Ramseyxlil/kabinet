import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sql from "mssql";
import { sqlConfig } from "./db.js";

// Applies prisma/migrations/*/migration.sql in order, once each. An app lock stops two
// instances from migrating at the same time.

export function migrationsDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const c of [join(here, "migrations"), join(here, "..", "..", "prisma", "migrations"), join(process.cwd(), "prisma", "migrations")]) {
    if (existsSync(c)) return c;
  }
  throw new Error("migrations folder not found");
}

let schema: string | null = null;
/** The newest migration applied to the database, once this instance has run them (for /api/health). */
export const schemaVersion = () => schema;

export async function runMigrations(log: (m: string) => void = console.log): Promise<string[]> {
  const pool = await new sql.ConnectionPool(sqlConfig() as unknown as sql.config).connect();
  const applied: string[] = [];
  try {
    await pool.request().batch(`IF OBJECT_ID('dbo._kabinet_migrations') IS NULL CREATE TABLE dbo._kabinet_migrations (name NVARCHAR(200) NOT NULL PRIMARY KEY, appliedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME());`);
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const lock = await new sql.Request(tx).query(`DECLARE @r INT; EXEC @r = sp_getapplock @Resource='kabinet-migrate', @LockMode='Exclusive', @LockOwner='Transaction', @LockTimeout=120000; SELECT @r AS r;`);
      if ((lock.recordset[0] as { r: number }).r < 0) throw new Error("could not get migration lock");
      const done = new Set((await new sql.Request(tx).query(`SELECT name FROM dbo._kabinet_migrations`)).recordset.map((r: { name: string }) => r.name));
      const dir = migrationsDir();
      for (const name of readdirSync(dir).filter((n) => /^\d{4}_/.test(n)).sort()) {
        if (done.has(name)) continue;
        const script = readFileSync(join(dir, name, "migration.sql"), "utf8")
          // Prisma wraps each script in its own transaction; we run inside ours.
          .replace(/^\s*BEGIN TRY\s*BEGIN TRAN;/m, "")
          .replace(/COMMIT TRAN;\s*END TRY\s*BEGIN CATCH[\s\S]*END CATCH\s*$/m, "");
        log(`applying migration ${name}`);
        await new sql.Request(tx).batch(script);
        await new sql.Request(tx).input("n", name).query(`INSERT INTO dbo._kabinet_migrations (name) VALUES (@n)`);
        applied.push(name);
      }
      await tx.commit();
      schema = [...done, ...applied].sort().at(-1) ?? null;
    } catch (e) {
      await tx.rollback().catch(() => undefined);
      throw e;
    }
  } finally {
    await pool.close();
  }
  return applied;
}
