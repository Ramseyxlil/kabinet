// Load test: N simulated guest households for M minutes against a live deployment. Each household
// opens the app (config), looks at recent alerts, and every CHECK_EVERY_MIN minutes (5: stress, 30: a
// busy hour) checks a medicine by
// typing its details (the confirm pipeline: Greenbook, alerts, rules, verdict). Device ids start with
// "loadtest-" so the data can be removed exactly afterwards (scripts/load-test-cleanup.ts).
//   BASE=https://... HOUSEHOLDS=50 MINUTES=30 SHARD=0 tsx api/scripts/load-test.ts
// Run as 20 shards on separate runners (.github/workflows/loadtest.yml): each runner has its own IP,
// so the per-IP limits apply as they would to real households. There is no bypass.
const BASE = process.env.BASE!;

const N = Number(process.env.HOUSEHOLDS ?? 1000);
const MINUTES = Number(process.env.MINUTES ?? 30);
/** Minutes between one household's checks: 5 is the stress profile, 30 a busy hour. */
const EVERY = Math.max(1, Number(process.env.CHECK_EVERY_MIN ?? 5));
const RUN = Date.now().toString(36);

const PRODUCTS = [
  { name: "Zonagin 500 mg Tablets", nrn: "A4-8550", expiryDate: "12/2027", activeIngredients: ["paracetamol"] },
  { name: "Lorergy Tablets 10 mg", nrn: "A4-6921", expiryDate: "02/2028", activeIngredients: ["loratadine"] },
  { name: "Nectadine Tablets", nrn: "A4-7933", expiryDate: "06/2028", activeIngredients: ["loratadine"] },
  { name: "Zentrofen Forte", nrn: "Z9-0000417", expiryDate: "03/2028", activeIngredients: ["ibuprofen"] },
];

type Stat = { n: number; errors: number; byStatus: Record<string, number>; ms: number[] };
const stats: Record<string, Stat> = {};
async function call(name: string, path: string, device: string, body?: unknown) {
  const s = (stats[name] ??= { n: 0, errors: 0, byStatus: {}, ms: [] });
  const t = Date.now();
  try {
    const r = await fetch(`${BASE}${path}`, {
      method: body ? "POST" : "GET",
      headers: { "x-device-id": device, "x-app-version": "2.0.0", ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(30_000),
    });
    await r.arrayBuffer();
    s.byStatus[r.status] = (s.byStatus[r.status] ?? 0) + 1;
    if (r.status >= 500 || r.status === 429) s.errors++;
  } catch {
    s.byStatus.network = (s.byStatus.network ?? 0) + 1;
    s.errors++;
  }
  s.n++;
  s.ms.push(Date.now() - t);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const end = Date.now() + MINUTES * 60_000;

async function household(i: number) {
  const device = `loadtest-${RUN}-${process.env.SHARD ?? "0"}-${String(i).padStart(4, "0")}`;
  // Households start spread over one check interval (a busy hour has no single opening burst).
  await sleep(Math.random() * Math.min(EVERY, MINUTES) * 60_000);
  while (Date.now() < end) {
    await call("config", "/api/config", device);
    await call("alerts", "/api/alerts/recent?limit=20", device);
    const p = PRODUCTS[Math.floor(Math.random() * PRODUCTS.length)]!;
    await call("check", "/api/snaps/manual", device, { lang: "en", fields: { name: p.name, nrn: p.nrn, expiryDate: p.expiryDate, activeIngredients: p.activeIngredients, batch: `LT${i}`, strength: null, form: null, manufactureDate: null } });
    // Never sleep past the end: the run must finish (and report) inside its time.
    await sleep(Math.min((EVERY - 1) * 60_000 + Math.random() * 120_000, Math.max(0, end - Date.now())));
  }
}

const pct = (a: number[], p: number) => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0;
};
const report = () => {
  const out: Record<string, unknown> = {};
  for (const [k, s] of Object.entries(stats)) out[k] = { requests: s.n, errors: s.errors, status: s.byStatus, p50: pct(s.ms, 50), p95: pct(s.ms, 95), p99: pct(s.ms, 99) };
  return out;
};
const timer = setInterval(() => console.log(new Date().toISOString().slice(11, 19), JSON.stringify(report())), 60_000);
await Promise.all(Array.from({ length: N }, (_, i) => household(i)));
clearInterval(timer);
console.log("FINAL", JSON.stringify({ run: RUN, households: N, minutes: MINUTES, ...report() }));
