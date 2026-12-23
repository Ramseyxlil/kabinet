#!/usr/bin/env node
/*
 * Small SQL helper for pausing and resuming Kabinet (see scripts/resume-kabinet.sh).
 * Connects to the database SQL_SERVER_HOST / SQL_DATABASE (default kabinet) with an Entra token from
 * the Azure CLI (env SQL_TOKEN).
 * Needs the `tedious` package on NODE_PATH; the resume script installs it into a temp folder.
 *
 *   node kabinet-sql.cjs pause-controls   <backup.json>   maintenance on + optional features off
 *   node kabinet-sql.cjs restore-controls <backup.json>   put the saved app-controls row back
 *   node kabinet-sql.cjs recreate-slot-user <name> <roles.json>
 *   node kabinet-sql.cjs show-controls
 *
 * <backup.json> is the saved row: [{ "key": "app-controls", "value": "<json>" }].
 */
const fs = require("fs");
const { Connection, Request, TYPES } = require("tedious");

// The deployment's server, for example <sql-server>.database.windows.net. No default: no real value lives in this repo.
const SERVER = process.env.SQL_SERVER_HOST;
const DATABASE = process.env.SQL_DATABASE || "kabinet";
const ACTOR = "azure-cli:pause-script";
const PAUSE_MESSAGE = { en: "Kabinet is paused for now. Please check back soon.", pcm: "Kabinet don pause for now. Abeg check back soon." };
// The same features the Mission control kill switch keeps on (api/src/routes/adminV2.ts).
const KILL_SWITCH_KEEP = new Set(["snaps", "explanations", "documents", "signups", "sharing", "notify_push", "notify_sms", "notify_email"]);

function connect() {
  if (!process.env.SQL_TOKEN) throw new Error("SQL_TOKEN is not set");
  if (!SERVER) throw new Error("SQL_SERVER_HOST is not set (for example <sql-server>.database.windows.net)");
  return new Promise((resolve, reject) => {
    const c = new Connection({
      server: SERVER,
      authentication: { type: "azure-active-directory-access-token", options: { token: process.env.SQL_TOKEN } },
      options: { database: DATABASE, encrypt: true, connectTimeout: 30000 },
    });
    c.on("connect", (err) => (err ? reject(err) : resolve(c)));
    c.connect();
  });
}

function run(c, sql, params = []) {
  return new Promise((resolve, reject) => {
    const rows = [];
    const r = new Request(sql, (e) => (e ? reject(e) : resolve(rows)));
    for (const [name, type, value] of params) r.addParameter(name, type, value);
    r.on("row", (cols) => rows.push(Object.fromEntries(cols.map((x) => [x.metadata.colName, x.value]))));
    c.execSql(r);
  });
}

function readBackup(file) {
  const rows = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(rows) || rows.length !== 1 || rows[0].key !== "app-controls") throw new Error(`${file} is not a saved app-controls row`);
  JSON.parse(rows[0].value); // must be valid JSON
  return rows[0].value;
}

/** What the pause writes: the saved controls with maintenance on and the kill switch applied. */
function pausedControls(savedValue) {
  const c = JSON.parse(savedValue);
  c.maintenance = { on: true, message: PAUSE_MESSAGE, until: null };
  c.features = Object.fromEntries(Object.entries(c.features || {}).map(([k, f]) => [k, KILL_SWITCH_KEEP.has(k) ? f : { ...f, on: false }]));
  return JSON.stringify(c);
}

async function writeControls(c, value, action, reason) {
  const n = await run(c, "UPDATE SystemState SET value = @v, updatedAt = SYSUTCDATETIME() WHERE [key] = 'app-controls'; SELECT @@ROWCOUNT AS n", [["v", TYPES.NVarChar, value]]);
  if (n[0].n !== 1) throw new Error("app-controls row not found");
  await run(c, "INSERT INTO AuditLog (actor, action, target, reason, createdAt) VALUES (@a, @act, NULL, @r, SYSUTCDATETIME())", [
    ["a", TYPES.NVarChar, ACTOR],
    ["act", TYPES.NVarChar, action],
    ["r", TYPES.NVarChar, reason],
  ]);
}

function summary(value) {
  const c = JSON.parse(value);
  const on = Object.entries(c.features || {}).filter(([, f]) => f.on !== false).map(([k]) => k);
  return `maintenance=${c.maintenance?.on ? "on" : "off"} message="${c.maintenance?.message?.en ?? ""}" features_on=${on.length}/${Object.keys(c.features || {}).length}`;
}

async function main() {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === "plan-pause") return console.log(summary(pausedControls(readBackup(a)))); // offline, for tests
  if (cmd === "plan-restore") return console.log(summary(readBackup(a))); // offline, for tests
  const c = await connect();
  try {
    if (cmd === "show-controls") {
      const r = await run(c, "SELECT value FROM SystemState WHERE [key] = 'app-controls'");
      console.log(r.length ? summary(r[0].value) : "no app-controls row");
    } else if (cmd === "pause-controls") {
      const v = pausedControls(readBackup(a));
      await writeControls(c, v, "maintenance on", "Paused from the CLI: maintenance on and kill switch (optional features off)");
      console.log("paused:", summary(v));
    } else if (cmd === "restore-controls") {
      const v = readBackup(a);
      await writeControls(c, v, "maintenance off", "Resumed from scripts/resume-kabinet.sh: app-controls restored from the pre-pause backup");
      console.log("restored:", summary(v));
    } else if (cmd === "recreate-slot-user") {
      // A recreated slot has a new managed identity, so its database user must be made again.
      if (!/^[A-Za-z0-9-]+$/.test(a || "")) throw new Error("bad user name");
      const roles = JSON.parse(fs.readFileSync(b, "utf8")).map((r) => r.role_name);
      if (!roles.every((r) => /^db_[a-z]+$/.test(r))) throw new Error("bad role list");
      await run(c, `IF EXISTS (SELECT 1 FROM sys.database_principals WHERE name = '${a}') DROP USER [${a}]`);
      await run(c, `CREATE USER [${a}] FROM EXTERNAL PROVIDER`);
      for (const r of roles) await run(c, `ALTER ROLE [${r}] ADD MEMBER [${a}]`);
      await run(c, `GRANT VIEW DEFINITION TO [${a}]`);
      console.log(`database user ${a} recreated with ${roles.join(", ")}, VIEW DEFINITION`);
    } else {
      throw new Error(`unknown command ${cmd}`);
    }
  } finally {
    c.close();
  }
}

main().catch((e) => {
  console.error("ERROR:", e.message);
  process.exit(1);
});
