import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getSecret } from "../lib/azure.js";
import { db } from "../lib/db.js";
import { flagOn, getControls } from "../lib/appControls.js";
import { HttpError } from "../auth.js";

// Pharmacy finder: nearby pharmacies from Azure Maps, with call and directions. Listed by distance
// only: no ranking, ratings or endorsement. The location is sent in the body (never in a URL, so it
// is never in request logs), rounded to about 100 m, and not stored.

const Near = z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180), radiusM: z.number().int().min(500).max(20000).default(5000) });
export type Pharmacy = { name: string; address: string | null; phone: string | null; lat: number; lon: number; distanceM: number };

export type MapsSearch = (lat: number, lon: number, radiusM: number) => Promise<Pharmacy[]>;

const azureMaps: MapsSearch = async (lat, lon, radiusM) => {
  const key = await getSecret("maps-key");
  const url = `https://atlas.microsoft.com/search/poi/category/json?api-version=1.0&query=pharmacy&lat=${lat}&lon=${lon}&radius=${radiusM}&limit=20&subscription-key=${encodeURIComponent(key)}`;
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new HttpError(502, "maps_unavailable", "We could not search for pharmacies right now. Try again in a moment.");
  const j = (await r.json()) as { results?: { dist: number; poi?: { name?: string; phone?: string }; address?: { freeformAddress?: string }; position?: { lat: number; lon: number } }[] };
  return (j.results ?? [])
    .filter((x) => x.poi?.name && x.position)
    .map((x) => ({ name: x.poi!.name!, address: x.address?.freeformAddress ?? null, phone: x.poi?.phone ?? null, lat: x.position!.lat, lon: x.position!.lon, distanceM: Math.round(x.dist) }));
};

let search: MapsSearch = azureMaps;
export const setMapsSearch = (s: MapsSearch | null) => void (search = s ?? azureMaps);

export async function pharmacyRoutes(app: FastifyInstance) {
  app.post("/api/pharmacies", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const c = await getControls(db());
    if (!flagOn("pharmacy_finder", c.features.pharmacy_finder, { memberId: req.member?.sub ?? null, deviceId: req.deviceId ?? null, appVersion: String(req.headers["x-app-version"] ?? "") || null })) {
      throw new HttpError(503, "feature_off", c.features.pharmacy_finder.message.en);
    }
    const b = Near.parse(req.body);
    const round = (n: number) => Math.round(n * 1000) / 1000;
    const list = await search(round(b.lat), round(b.lon), b.radiusM);
    // By distance only. No ranking.
    return { pharmacies: list.sort((a, z2) => a.distanceM - z2.distanceM), source: "Azure Maps" };
  });
}
