import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { whoMatch, nameTokens } from "../../api/src/lib/who.js";
import { parseWhoList } from "../src/jobs/who.js";

describe("WHO alerts", () => {
  it("reads alert links and their dates from the WHO list page", () => {
    const items = parseWhoList(readFileSync(join(__dirname, "fixtures", "who-list.html"), "utf8"));
    expect(items.length).toBeGreaterThan(0);
    expect(items[0]!.url).toMatch(/^https:\/\/www\.who\.int\/news\/item\/\d{2}-\d{2}-\d{4}-medical-product-alert/);
    expect(items[0]!.publishedAt.getUTCFullYear()).toBeGreaterThan(2015);
  });

  it("matches by every distinctive name word, and by batch when the alert lists batches", () => {
    const p = { name: "Darzalex (daratumumab) 400 mg", batches: ["ABC123"], manufacturer: null };
    expect(nameTokens(p.name)).toEqual(["darzalex", "daratumumab"]);
    expect(whoMatch(p, { name: "Darzalex daratumumab injection", batch: "ABC 123" })).toBe("name+batch");
    expect(whoMatch(p, { name: "Darzalex daratumumab injection", batch: "XYZ999" })).toBeNull();
    expect(whoMatch(p, { name: "Daratumumab generic", batch: "ABC123" })).toBeNull();
    expect(whoMatch({ name: "Combiart", batches: [], manufacturer: null }, { name: "Combiart Dispersible", batch: null })).toBe("name");
  });
});
