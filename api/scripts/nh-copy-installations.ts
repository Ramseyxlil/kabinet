// Copies every app installation (FCM token, tags, templates) from one Notification Hub to another,
// for moving the hub to a new namespace without any phone losing its push registration.
//   SQL_SERVER=... SQL_DATABASE=kabinet NH_FROM="<connection string>" NH_TO="<connection string>" \
//     tsx scripts/nh-copy-installations.ts [apply]
// Without "apply" it only reads both hubs and reports. The installation ids come from PushDevice
// (the database keeps only a hash of each token; the token itself lives in the hub). Safe to rerun:
// an installation already in the new hub is left alone, as the phone may have registered there since
// with a fresher token.
import { db } from "../src/lib/db.js";
import { NH_HUB, sasToken } from "../src/lib/senders.js";

type Conn = { endpoint: string; keyName: string; key: string };
function parse(c: string): Conn {
  const parts = Object.fromEntries(c.split(";").filter(Boolean).map((kv) => [kv.slice(0, kv.indexOf("=")), kv.slice(kv.indexOf("=") + 1)]));
  return { endpoint: String(parts.Endpoint ?? "").replace("sb://", "https://").replace(/\/?$/, "/"), keyName: parts.SharedAccessKeyName ?? "", key: parts.SharedAccessKey ?? "" };
}

const API = "api-version=2020-06";

async function call(c: Conn, method: "GET" | "PUT", id: string, body?: string) {
  const url = `${c.endpoint}${NH_HUB}/installations/${encodeURIComponent(id)}`;
  return fetch(`${url}?${API}`, {
    method,
    headers: { authorization: sasToken(`${c.endpoint}${NH_HUB}`, c.keyName, c.key), "content-type": "application/json" },
    body,
  });
}

async function main() {
  const apply = process.argv[2] === "apply";
  const from = parse(process.env.NH_FROM ?? "");
  const to = parse(process.env.NH_TO ?? "");
  if (!from.key || !to.key) throw new Error("set NH_FROM and NH_TO (connection strings)");
  if (from.endpoint === to.endpoint) throw new Error("NH_FROM and NH_TO are the same namespace");
  const devices = await db().pushDevice.findMany({ select: { installationId: true, disabledAt: true } });
  const ids = [...new Set(devices.map((d) => d.installationId))];
  let copied = 0, missing = 0, already = 0, failed = 0;
  for (const id of ids) {
    const r = await call(from, "GET", id);
    if (r.status === 404) { missing++; continue; }
    if (!r.ok) { failed++; console.error(`read ${id.slice(0, 8)}: ${r.status}`); continue; }
    const body = await r.text();
    if ((await call(to, "GET", id)).ok) { already++; continue; }
    if (!apply) continue;
    const w = await call(to, "PUT", id, body);
    if (w.ok) copied++;
    else { failed++; console.error(`write ${id.slice(0, 8)}: ${w.status} ${(await w.text()).slice(0, 200)}`); }
  }
  console.log(JSON.stringify({ devices: devices.length, installations: ids.length, inOldHub: ids.length - missing - failed, notInOldHub: missing, alreadyInNewHub: already, copied: apply ? copied : "dry run", failed }));
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
