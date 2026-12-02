// Yoruba, Hausa and Igbo: drafts seeded for review, only approved text served to the app, safety
// text flagged, reviewers are owners or pharmacists, and every review is in the audit log.
import { beforeAll, describe, expect, it } from "vitest";
import { harness } from "./support/harness.js";
import { setAdminVerifier } from "../src/auth.js";
import { setSecretOverride } from "../src/lib/azure.js";
import { seedTranslations } from "../src/routes/translations.js";
import drafts from "../src/l10n/drafts.json" with { type: "json" };

const h = await harness();
const as = (email: string) => {
  setAdminVerifier(async () => ({ oid: `oid-${email}`, email, name: email }));
  return { authorization: "Bearer admin-token" };
};

beforeAll(async () => {
  setSecretOverride("admin-emails", "owner@example.org");
  setSecretOverride("admin-oids", "");
  await h.app.inject({ method: "POST", url: "/api/admin/v2/roles", headers: as("owner@example.org"), payload: { email: "pharm@example.org", role: "pharmacist" } });
  await h.app.inject({ method: "POST", url: "/api/admin/v2/roles", headers: as("owner@example.org"), payload: { email: "help@example.org", role: "support" } });
});

describe("translations", () => {
  it("the bundled drafts cover every key in all three languages, safety text flagged", () => {
    const list = drafts as { lang: string; key: string; safety: boolean; draft: string }[];
    const keys = new Set(list.filter((d) => d.lang === "yo").map((d) => d.key));
    expect(keys.size).toBeGreaterThan(400);
    for (const lang of ["ha", "ig"]) expect(new Set(list.filter((d) => d.lang === lang).map((d) => d.key))).toEqual(keys);
    expect(list.find((d) => d.lang === "yo" && d.key === "callPharmacist")!.safety).toBe(true);
    expect(list.find((d) => d.lang === "yo" && d.key === "today")!.safety).toBe(false);
    // Placeholders survive translation.
    for (const d of list.filter((x) => x.key === "callContact")) expect(d.draft).toContain("{name}");
  });

  it("seeds drafts once; nothing is served to the app until approved; approval reaches it", async () => {
    const first = await seedTranslations(h.db as never);
    expect(first.added).toBe((drafts as unknown[]).length);
    expect((await seedTranslations(h.db as never)).added).toBe(0);

    const before = (await h.app.inject({ method: "GET", url: "/api/translations/yo" })).json();
    expect(before.strings).toEqual({});

    const pharm = as("pharm@example.org");
    const list = (await h.app.inject({ method: "GET", url: "/api/admin/v2/translations?lang=yo&safety=true", headers: pharm })).json();
    const row = list.items.find((i: { key: string }) => i.key === "callPharmacist");
    expect(row.status).toBe("draft");
    const ok = await h.app.inject({ method: "PUT", url: `/api/admin/v2/translations/${row.id}`, headers: pharm, payload: { status: "approved", text: "Bá oníṣègùn tàbí dókítà sọ̀rọ̀ lónìí" } });
    expect(ok.statusCode, ok.body).toBe(200);

    const after = (await h.app.inject({ method: "GET", url: "/api/translations/yo" })).json();
    expect(after.strings.callPharmacist).toEqual({ text: "Bá oníṣègùn tàbí dókítà sọ̀rọ̀ lónìí", reviewed: true, safety: true });
    const audit = await h.db.auditLog.findMany({ where: { action: "translation_approved" } });
    expect(audit.map((a) => a.target as string)).toContain("yo:callPharmacist");
  });

  it("when the English changes, the approved translation goes back to review", async () => {
    const changed = (drafts as { lang: string; key: string; source: string; draft: string; safety: boolean }[]).map((d) => (d.lang === "yo" && d.key === "callPharmacist" ? { ...d, source: d.source + " Now." } : d));
    expect((await seedTranslations(h.db as never, changed)).updated).toBe(1);
    expect((await h.app.inject({ method: "GET", url: "/api/translations/yo" })).json().strings.callPharmacist).toBeUndefined();
  });

  it("support cannot review translations; unknown languages are refused", async () => {
    expect((await h.app.inject({ method: "GET", url: "/api/admin/v2/translations", headers: as("help@example.org") })).statusCode).toBe(403);
    expect((await h.app.inject({ method: "GET", url: "/api/translations/fr" })).statusCode).toBe(400);
  });
});
