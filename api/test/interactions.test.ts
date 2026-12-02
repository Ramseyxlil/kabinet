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
import { setMapsSearch } from "../src/routes/pharmacies.js";

describe("pharmacy finder", async () => {
  const h = await harness();
  it("lists by distance only, rounds the location, and keeps it out of the URL", async () => {
    let seen: number[] = [];
    setMapsSearch(async (lat, lon) => {
      seen = [lat, lon];
      return [
        { name: "Far Pharmacy", address: "B", phone: null, lat: 0, lon: 0, distanceM: 900 },
        { name: "Near Pharmacy", address: "A", phone: "+234800", lat: 0, lon: 0, distanceM: 120 },
      ];
    });
    const r = await h.app.inject({ method: "POST", url: "/api/pharmacies", headers: { "x-device-id": "device-maps-0001" }, payload: { lat: 6.524412, lon: 3.379205 } });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().pharmacies.map((p: { name: string }) => p.name)).toEqual(["Near Pharmacy", "Far Pharmacy"]);
    expect(seen).toEqual([6.524, 3.379]);
    setMapsSearch(null);
  });
});
