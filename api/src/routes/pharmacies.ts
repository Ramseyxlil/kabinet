import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getSecret } from "../lib/azure.js";
import { db } from "../lib/db.js";
import { flagOn, getControls } from "../lib/appControls.js";
import { HttpError } from "../auth.js";

// Pharmacy finder: nearby pharmacies with call and directions. Listed by distance only: no ranking,
// ratings or endorsement. The location is sent in the body (never in a URL, so it is never in
// request logs), rounded to about 100 m before it leaves the API, and not stored. Nothing else is
// sent: no health data, no account, no device.
//
// Two sources, merged and de-duplicated: Azure Maps (the pharmacy category, 7326) and OpenStreetMap
// (Overpass, amenity=pharmacy), as Azure Maps lists few Nigerian pharmacies (see DECISIONS.md). The
// search starts small and widens step by step to 20 km until enough come back; "Search a wider
// area" asks for 50 km.

const Near = z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180), radiusM: z.number().int().min(500).max(50000).optional() });
export type Pharmacy = { name: string; address: string | null; phone: string | null; lat: number; lon: number; distanceM: number };

/** One source: pharmacies within radiusM of a (rounded) point. */
export type MapsSearch = (lat: number, lon: number, radiusM: number) => Promise<Pharmacy[]>;

export const RADII = [2000, 5000, 10000, 20000];
/** Widen until at least this many, or 20 km. */
export const ENOUGH = 5;

export function distanceM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return Math.round(2 * r * Math.asin(Math.sqrt(a)));
}

const azureMaps: MapsSearch = async (lat, lon, radiusM) => {
  const key = await getSecret("maps-key");
  const url = `https://atlas.microsoft.com/search/nearby/json?api-version=1.0&categorySet=7326&lat=${lat}&lon=${lon}&radius=${radiusM}&limit=100&subscription-key=${encodeURIComponent(key)}`;
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`azure maps ${r.status}`);
  const j = (await r.json()) as { results?: { dist: number; poi?: { name?: string; phone?: string }; address?: { freeformAddress?: string }; position?: { lat: number; lon: number } }[] };
  return (j.results ?? [])
    .filter((x) => x.poi?.name && x.position)
    .map((x) => ({ name: x.poi!.name!, address: x.address?.freeformAddress ?? null, phone: x.poi?.phone ?? null, lat: x.position!.lat, lon: x.position!.lon, distanceM: Math.round(x.dist) }));
};

type OsmElement = { lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> };

// Two public Overpass servers asked at once; the first good answer is used (either alone is often slow).
const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];

const openStreetMap: MapsSearch = async (lat, lon, radiusM) => {
  const q = `[out:json][timeout:10];(node["amenity"="pharmacy"](around:${radiusM},${lat},${lon});way["amenity"="pharmacy"](around:${radiusM},${lat},${lon}););out center 200;`;
  const ask = async (url: string) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "Kabinet pharmacy finder" },
      body: new URLSearchParams({ data: q }).toString(),
      // A bonus source: never let it make the search slow.
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`overpass ${res.status}`);
    return res;
  };
  const r = await Promise.any(OVERPASS.map(ask));
  const j = (await r.json()) as { elements?: OsmElement[] };
  return (j.elements ?? []).flatMap((e) => {
    const p = e.center ?? (e.lat !== undefined && e.lon !== undefined ? { lat: e.lat, lon: e.lon } : null);
    if (!p) return [];
    const t = e.tags ?? {};
    const address = [t["addr:housenumber"], t["addr:street"], t["addr:suburb"] ?? t["addr:city"]].filter(Boolean).join(" ") || null;
    return [{ name: t.name ?? t.brand ?? "Pharmacy", address, phone: t.phone ?? t["contact:phone"] ?? null, lat: p.lat, lon: p.lon, distanceM: distanceM(lat, lon, p.lat, p.lon) }];
  });
};

const key = (name: string) => name.toLowerCase().replace(/pharmacy|pharmacies|chemist|ltd|limited|nig|&/g, "").replace(/[^a-z0-9]/g, "");

/** One entry per pharmacy: the same name within 150 m, or any two within 25 m, are the same place. */
export function mergePharmacies(lists: Pharmacy[][]): Pharmacy[] {
  const out: Pharmacy[] = [];
  for (const p of lists.flat()) {
    const same = out.find((q) => {
      const d = distanceM(p.lat, p.lon, q.lat, q.lon);
      const a = key(p.name), b = key(q.name);
      return d <= 25 || (d <= 150 && !!a && !!b && (a === b || a.includes(b) || b.includes(a)));
    });
    if (!same) out.push({ ...p });
    else {
      // Keep the fuller record: a real name, an address and a phone number from either source.
      if (same.name === "Pharmacy" && p.name !== "Pharmacy") same.name = p.name;
      same.address ??= p.address;
      same.phone ??= p.phone;
    }
  }
  return out.sort((a, z2) => a.distanceM - z2.distanceM);
}

/**
 * Pharmacies do not move: OpenStreetMap answers are kept for a day per area of about 2 km, so a
 * search near an earlier one does not depend on the public Overpass servers (often slow or busy).
 * Asked for the area's centre with 2 km more radius, then measured from the person's point.
 */
const osmCache = new Map<string, { at: number; list: Pharmacy[] }>();
export const clearOsmCache = () => osmCache.clear();
const cachedOpenStreetMap: MapsSearch = async (lat, lon, radiusM) => {
  const cell = (n: number) => Math.round(n * 50) / 50;
  const k = `${cell(lat)},${cell(lon)},${radiusM}`;
  const hit = osmCache.get(k);
  let list = hit && Date.now() - hit.at < 86_400_000 ? hit.list : null;
  if (!list) {
    list = await openStreetMap(cell(lat), cell(lon), radiusM + 2000);
    if (osmCache.size > 2000) osmCache.delete(osmCache.keys().next().value!);
    osmCache.set(k, { at: Date.now(), list });
  }
  return list.map((p) => ({ ...p, distanceM: distanceM(lat, lon, p.lat, p.lon) })).filter((p) => p.distanceM <= radiusM);
};

let sources: { name: string; search: MapsSearch }[] = [
  { name: "Azure Maps", search: azureMaps },
  { name: "OpenStreetMap", search: cachedOpenStreetMap },
];
const defaultSources = sources;
/** Tests replace the sources; null puts the real ones back. A single function replaces both. */
export const setMapsSearch = (s: MapsSearch | { name: string; search: MapsSearch }[] | null) =>
  void (sources = s === null ? defaultSources : typeof s === "function" ? [{ name: "Azure Maps", search: s }] : s);

type Log = (level: "info" | "warn", obj: object, msg: string) => void;

/**
 * Pharmacies near a point, nearest first, from every source, merged. The point is rounded to about
 * 100 m here, before any source sees it. Each source is asked once, for the widest step; the
 * smallest step (2, 5, 10, 20 km) with enough results is returned, or 50 km when asked for.
 */
export async function findPharmacies(rawLat: number, rawLon: number, startM?: number, log: Log = () => {}) {
  const round = (n: number) => Math.round(n * 1000) / 1000;
  const lat = round(rawLat), lon = round(rawLon);
    // Widens by itself to 20 km; further (up to 50 km) only when the person asks for a wider area.
    const start = startM ?? RADII[0]!;
    const steps = start > RADII[RADII.length - 1]! ? [start] : RADII.filter((r) => r >= start);
    // Each source is asked once, for the widest step; the smallest step with enough is shown.
    const widest = steps[steps.length - 1]!;
    const got = await Promise.allSettled(sources.map((s) => s.search(lat, lon, widest)));
    const ok = got.flatMap((g, i) => (g.status === "fulfilled" ? [{ name: sources[i]!.name, list: g.value }] : []));
    for (const [i, g] of got.entries()) if (g.status === "rejected") log("warn", { source: sources[i]!.name, radiusM: widest, err: String(g.reason).slice(0, 200) }, "pharmacy source failed");
    if (!ok.length) throw new HttpError(502, "maps_unavailable", "We could not search for pharmacies right now. Try again in a moment.");
    const all = mergePharmacies(ok.map((x) => x.list));
    let radiusM = widest;
    let list = all;
    for (const r of steps) {
      const within = all.filter((p) => p.distanceM <= r);
      if (within.length >= ENOUGH || r === widest) {
        radiusM = r;
        list = within;
        break;
      }
    }
    const used = ok.filter((x) => x.list.some((p) => p.distanceM <= radiusM)).map((x) => x.name);
    log("info", { radiusM, found: list.length, sources: used }, "pharmacy search");
  return { pharmacies: list.slice(0, 50), radiusM, widerRadiusM: radiusM < 50000 ? 50000 : null, sources: used };
}

export async function pharmacyRoutes(app: FastifyInstance) {
  app.post("/api/pharmacies", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const c = await getControls(db());
    if (!flagOn("pharmacy_finder", c.features.pharmacy_finder, { memberId: req.member?.sub ?? null, deviceId: req.deviceId ?? null, appVersion: String(req.headers["x-app-version"] ?? "") || null })) {
      throw new HttpError(503, "feature_off", c.features.pharmacy_finder.message.en);
    }
    const b = Near.parse(req.body);
    const r = await findPharmacies(b.lat, b.lon, b.radiusM, (level, obj, msg) => req.log[level](obj, msg));
    // By distance only. No ranking.
    return r;
  });
}
