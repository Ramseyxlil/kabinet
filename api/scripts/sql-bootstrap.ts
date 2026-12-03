// One-time (repeatable) database setup, run by a member of the kabinet-sql-admins group:
//   SQL_SERVER=... SQL_DATABASE=kabinet WEB_APP_ID=<client id> WEB_APP_NAME=... FUNC_APP_ID=... FUNC_APP_NAME=... [WEB_STAGING_ID=<slot client id>] tsx scripts/sql-bootstrap.ts
// Creates contained users for the Web App and Function App managed identities, grants roles,
// then applies migrations. Uses SIDs so the SQL server needs no Graph permissions.
import sql from "mssql";
import { sqlConfig } from "../src/lib/db.js";
import { runMigrations } from "../src/lib/migrate.js";

const users = [
  { name: process.env.WEB_APP_NAME!, appId: process.env.WEB_APP_ID!, roles: ["db_datareader", "db_datawriter", "db_ddladmin"] },
  { name: process.env.FUNC_APP_NAME!, appId: process.env.FUNC_APP_ID!, roles: ["db_datareader", "db_datawriter"] },
  // The Web App's staging slot (zero-downtime deploys): same roles as the Web App, as it runs the
  // migrations while it warms up before the swap. Optional, for setups without a slot.
  ...(process.env.WEB_STAGING_ID ? [{ name: process.env.WEB_STAGING_NAME ?? `${process.env.WEB_APP_NAME}-staging`, appId: process.env.WEB_STAGING_ID, roles: ["db_datareader", "db_datawriter", "db_ddladmin"] }] : []),
];

async function main() {
  const pool = await new sql.ConnectionPool(sqlConfig() as unknown as sql.config).connect();
  for (const u of users) {
    if (!u.name || !u.appId) throw new Error("set WEB_APP_NAME/WEB_APP_ID/FUNC_APP_NAME/FUNC_APP_ID");
    if (!/^[a-z0-9-]+$/i.test(u.name) || !/^[0-9a-f-]{36}$/i.test(u.appId)) throw new Error("bad name or id");
    await pool.request().batch(`
IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'${u.name}')
BEGIN
  DECLARE @sid NVARCHAR(100) = CONVERT(NVARCHAR(100), CONVERT(VARBINARY(16), CAST('${u.appId}' AS UNIQUEIDENTIFIER)), 1);
  EXEC('CREATE USER [${u.name}] WITH SID = ' + @sid + ', TYPE = E');
END`);
    for (const r of u.roles) await pool.request().batch(`IF IS_ROLEMEMBER('${r}', '${u.name}') = 0 ALTER ROLE ${r} ADD MEMBER [${u.name}];`);
    console.log(`user ${u.name}: ${u.roles.join(", ")}`);
  }
  // The Web App also needs EXECUTE for sp_getapplock (granted to public by default) and VIEW DEFINITION for migrations.
  for (const u of users.filter((x) => x.roles.includes("db_ddladmin"))) await pool.request().batch(`GRANT VIEW DEFINITION TO [${u.name}];`);
  await pool.close();
  const applied = await runMigrations();
  console.log("migrations applied:", applied.length ? applied.join(", ") : "none (up to date)");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
