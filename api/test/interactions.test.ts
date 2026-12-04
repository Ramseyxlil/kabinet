// Leaflet-stated interactions: only the medicine's own leaflet, only "do not take with" sentences,
// only ingredients actually in the person's active cabinet; always amber with the exact sentence.
import { describe, expect, it } from "vitest";
import { interactionText, leafletInteractions } from "../src/rules/interactions.js";

const LEAFLET =
  "4.5 Interaction with other medicinal products. Do not take this medicine with warfarin or other anticoagulants, as the risk of bleeding increases. Avoid NSAIDs such as diclofenac while taking it. It may be taken with food. Paracetamol is the active ingredient.";

describe("leaflet-stated interactions", () => {
  it("finds an ingredient named in a 'do not take with' sentence, with the exact sentence", () => {
    const r = leafletInteractions(LEAFLET, ["paracetamol"], [{ id: "k1", name: "Warfarin 5 mg", ingredients: ["warfarin"] }]);
    expect(r).toEqual([{ otherPackId: "k1", otherPack: "Warfarin 5 mg", ingredient: "warfarin", quote: "Do not take this medicine with warfarin or other anticoagulants, as the risk of bleeding increases." }]);
  });

  it("finds an ingredient named only by its class in the leaflet", () => {
    const r = leafletInteractions(LEAFLET, ["paracetamol"], [{ id: "k2", name: "Ibuprofen 400", ingredients: ["ibuprofen"] }]);
    expect(r).toHaveLength(1);
    expect(r[0]!.quote).toBe("Avoid NSAIDs such as diclofenac while taking it.");
  });

  it("ignores sentences that do not warn, the medicine's own ingredients, and packs not mentioned", () => {
    expect(leafletInteractions(LEAFLET, ["paracetamol"], [{ id: "k3", name: "Another paracetamol", ingredients: ["paracetamol"] }])).toEqual([]);
    expect(leafletInteractions("It may be taken with warfarin.", [], [{ id: "k1", name: "Warfarin", ingredients: ["warfarin"] }])).toEqual([]);
    expect(leafletInteractions(LEAFLET, ["paracetamol"], [{ id: "k4", name: "Amlodipine", ingredients: ["amlodipine"] }])).toEqual([]);
    expect(leafletInteractions(null, [], [{ name: "x", ingredients: ["warfarin"] }])).toEqual([]);
  });

  it("the message quotes the leaflet and says to ask a pharmacist before taking both, never more", () => {
    const [f] = leafletInteractions(LEAFLET, ["paracetamol"], [{ id: "k1", name: "Warfarin 5 mg", ingredients: ["warfarin"] }]);
    const t = interactionText("Mama", f!);
    expect(t.en).toContain('"Do not take this medicine with warfarin');
    expect(t.en).toContain("Ask your pharmacist before taking both.");
    expect(t.en).not.toMatch(/stop|danger|fake/i);
  });
});

// ---- pharmacy finder ----
import { harness } from "./support/harness.js";
import { mergePharmacies, setMapsSearch, type Pharmacy } from "../src/routes/pharmacies.js";

describe("pharmacy finder", async () => {
  const h = await harness();
  it("lists by distance only, rounds the location, and keeps it out of the URL", async () => {
    let seen: number[] = [];
    setMapsSearch(async (lat, lon) => {
      seen = [lat, lon];
      return [
        { name: "Far Pharmacy", address: "B", phone: null, lat: 6.532, lon: 3.379, distanceM: 900 },
        { name: "Near Pharmacy", address: "A", phone: "+234800", lat: 6.525, lon: 3.379, distanceM: 120 },
      ];
    });
    const r = await h.app.inject({ method: "POST", url: "/api/pharmacies", headers: { "x-device-id": "device-maps-0001" }, payload: { lat: 6.524412, lon: 3.379205 } });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().pharmacies.map((p: { name: string }) => p.name)).toEqual(["Near Pharmacy", "Far Pharmacy"]);
    expect(seen).toEqual([6.524, 3.379]);
    setMapsSearch(null);
  });

  const at = (name: string, lat: number, lon: number, distanceM: number, extra: Partial<Pharmacy> = {}): Pharmacy => ({ name, address: null, phone: null, lat, lon, distanceM, ...extra });

  it("widens step by step to 20 km until enough come back, and says how far it looked", async () => {
    const asked: number[] = [];
    setMapsSearch(async (_lat, _lon, r) => {
      asked.push(r);
      // Six pharmacies 1.1 to 6.7 km away, and two more at 15 and 30 km.
      return [...[1, 2, 3, 4, 5, 6].map((i) => at(`P${i}`, 9.07 + i / 100, 7.48, i * 1110)), at("Far", 9.2, 7.48, 15000), at("Very far", 9.34, 7.48, 30000)].filter((p) => p.distanceM <= r);
    });
    const r = await h.app.inject({ method: "POST", url: "/api/pharmacies", headers: { "x-device-id": "device-maps-0002" }, payload: { lat: 9.07, lon: 7.48 } });
    expect(r.statusCode, r.body).toBe(200);
    // One call per source for 20 km; the smallest step with five or more is shown.
    expect(asked).toEqual([20000]);
    expect(r.json().radiusM).toBe(10000);
    expect(r.json().pharmacies).toHaveLength(6);
    expect(r.json().widerRadiusM).toBe(50000);
    // "Search a wider area" asks for 50 km.
    asked.length = 0;
    const w = await h.app.inject({ method: "POST", url: "/api/pharmacies", headers: { "x-device-id": "device-maps-0002" }, payload: { lat: 9.07, lon: 7.48, radiusM: 50000 } });
    expect(asked).toEqual([50000]);
    expect(w.json().radiusM).toBe(50000);
    expect(w.json().pharmacies).toHaveLength(8);
    expect(w.json().widerRadiusM).toBeNull();
    setMapsSearch(null);
  });

  it("merges Azure Maps and OpenStreetMap into one entry per pharmacy, keeping the fuller record", async () => {
    setMapsSearch([
      { name: "Azure Maps", search: async () => [at("Medplus Pharmacy", 9.0701, 7.4801, 150, { address: "Wuse 2" }), at("Alpha Chemist", 9.08, 7.49, 1500)] },
      { name: "OpenStreetMap", search: async () => [at("MedPlus", 9.0702, 7.4802, 160, { phone: "+2348000000000" }), at("Pharmacy", 9.0901, 7.5001, 2500), at("Zeta Pharmacy", 9.05, 7.47, 3000)] },
    ]);
    const r = await h.app.inject({ method: "POST", url: "/api/pharmacies", headers: { "x-device-id": "device-maps-0003" }, payload: { lat: 9.07, lon: 7.48, radiusM: 20000 } });
    const list = r.json().pharmacies as Pharmacy[];
    expect(list.map((p) => p.name)).toEqual(["Medplus Pharmacy", "Alpha Chemist", "Pharmacy", "Zeta Pharmacy"]);
    expect(list[0]).toMatchObject({ address: "Wuse 2", phone: "+2348000000000" });
    expect(r.json().sources).toEqual(["Azure Maps", "OpenStreetMap"]);
    setMapsSearch(null);
  });

  it("one source down still answers; both down is a clear error, never an empty list", async () => {
    setMapsSearch([
      { name: "Azure Maps", search: async () => { throw new Error("azure maps 500"); } },
      { name: "OpenStreetMap", search: async () => [1, 2, 3, 4, 5].map((i) => at(`O${i}`, 9.07, 7.48 + i / 100, i * 900)) },
    ]);
    const one = await h.app.inject({ method: "POST", url: "/api/pharmacies", headers: { "x-device-id": "device-maps-0004" }, payload: { lat: 9.07, lon: 7.48 } });
    expect(one.statusCode).toBe(200);
    expect(one.json().pharmacies).toHaveLength(5);
    setMapsSearch([
      { name: "Azure Maps", search: async () => { throw new Error("azure maps 500"); } },
      { name: "OpenStreetMap", search: async () => { throw new Error("overpass 504"); } },
    ]);
    const none = await h.app.inject({ method: "POST", url: "/api/pharmacies", headers: { "x-device-id": "device-maps-0004" }, payload: { lat: 9.07, lon: 7.48 } });
    expect(none.statusCode).toBe(502);
    expect(none.json().code).toBe("maps_unavailable");
    setMapsSearch(null);
  });

  it("merging: the same name within 150 m or any two within 25 m are one place", () => {
    const m = mergePharmacies([[at("Health Plus", 9.07, 7.48, 10)], [at("HealthPlus Pharmacy Ltd", 9.0705, 7.4805, 70), at("Other", 9.07001, 7.48001, 11), at("Health Plus", 9.09, 7.48, 2200)]]);
    expect(m.map((p) => p.name)).toEqual(["Health Plus", "Health Plus"]);
  });
});
