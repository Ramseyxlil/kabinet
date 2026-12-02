import { beforeEach, describe, expect, it } from "vitest";
import { setDb } from "../../api/src/lib/db.js";
import { EMBED_DIMS, MemoryKnowledgeStore, setEmbedder, setKnowledgeStore } from "../../api/src/lib/knowledge.js";
import { HELP_DOCS } from "../../api/src/l10n/helpDocs.js";
import { fakeDb } from "../../api/test/fakeDb.js";
import { knowledgeIndex } from "../src/jobs/knowledge.js";

let d: ReturnType<typeof fakeDb>;
let store: MemoryKnowledgeStore;
let embedded = 0;
beforeEach(() => {
  d = fakeDb();
  setDb(d);
  store = new MemoryKnowledgeStore();
  setKnowledgeStore(store);
  embedded = 0;
  setEmbedder({ embed: async (t) => ((embedded += t.length), t.map(() => new Array(EMBED_DIMS).fill(0.1))) });
});

const leaflet = "Amoxicillin Capsules. 4.1 Therapeutic indications: infections. 4.2 Posology and method of administration: Adults: one capsule three times daily. 4.3 Contraindications: allergy to penicillins.";

describe("knowledge index", () => {
  it("indexes the help pages once and each pending leaflet by section; a repeat run embeds nothing new", async () => {
    const pending = async () => [{ productId: 7, text: leaflet }];
    const first = await knowledgeIndex(d as never, pending);
    expect(first.help).toBe(HELP_DOCS.length);
    expect(first.leaflets).toBe(1);
    expect(store.rows.filter((r) => r.source === "leaflet").map((r) => r.section)).toEqual(expect.arrayContaining(["Indications", "How to take", "Do not take if"]));
    const before = embedded;
    const second = await knowledgeIndex(d as never, pending);
    expect(second.help).toBe(0);
    expect(second.chunks).toBe(0);
    expect(embedded).toBe(before);
  });
});
