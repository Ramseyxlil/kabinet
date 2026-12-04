// Runs the real pharmacy search (Azure Maps and OpenStreetMap, merged) for Nigerian places and
// prints how many come back and how far it looked. Read-only.
//   tsx api/scripts/pharmacy-check.ts
import { findPharmacies } from "../src/routes/pharmacies.js";

const places: [string, number, number][] = [
  ["Abuja Wuse", 9.07, 7.48], ["Abuja Garki", 9.033, 7.483], ["Abuja Maitama", 9.083, 7.5],
  ["Lagos Ikeja", 6.602, 3.352], ["Lagos Lekki", 6.47, 3.585], ["Lagos Yaba", 6.51, 3.371], ["Kano", 12.002, 8.592],
];
for (const [name, lat, lon] of places) {
  const t = Date.now();
  const warn: string[] = [];
  const r = await findPharmacies(lat, lon, undefined, (level, obj) => { if (level === "warn") warn.push((obj as { source: string }).source); });
  console.log(`${name}: ${r.pharmacies.length} within ${r.radiusM / 1000} km, from ${r.sources.join(" + ") || "none"}${warn.length ? ` (failed: ${warn.join(", ")})` : ""}, ${Date.now() - t} ms`);
}
process.exit(0);
