// Round trips for pack actions, including the exact failing case from a real phone on 22 Nov 2026:
// Fixturol, green, expiry 07/2027, reminders 08:00 and 20:00 from the leaflet, expiry reminder on.
import { beforeAll, describe, expect, it } from "vitest";
import { harness } from "./support/harness.js";

const h = await harness();

describe("pack round trips", () => {
  let auth: Record<string, string>;
  let snapId: string;
  beforeAll(async () => {
    auth = await h.signedIn("roundtrip@example.com");
    snapId = await h.confirmedSnap("green-front.png", auth);
  });

  it("saves a pack with two leaflet reminders and the expiry reminder", async () => {
    const r = await h.app.inject({ method: "POST", url: "/api/packs", headers: auth, payload: { snapId, checkinEnabled: false, expiryReminder: true, schedule: { times: ["08:00", "20:00"], sourceText: "One tablet twice daily." } } });
    expect(r.statusCode, r.body).toBe(200);
    const pack = r.json().pack;
    expect(pack.status).toBe("active");
    expect(pack.expiryReminder).toBe(true);
    expect(pack.schedules[0].times).toEqual(["08:00", "20:00"]);
  });

  it("a retried save returns the same pack instead of a duplicate", async () => {
    const again = await h.app.inject({ method: "POST", url: "/api/packs", headers: auth, payload: { snapId, checkinEnabled: false, expiryReminder: true, schedule: { times: ["08:00", "20:00"] } } });
    expect(again.statusCode).toBe(200);
    expect(again.json().existing).toBe(true);
    const cab = await h.app.inject({ method: "GET", url: "/api/cabinet", headers: auth });
    expect(cab.json().packs.filter((p: { snapId: string }) => p.snapId === snapId)).toHaveLength(1);
  });

  it("mark as finished saves and survives a reload", async () => {
    const cab = await h.app.inject({ method: "GET", url: "/api/cabinet", headers: auth });
    const id = cab.json().packs[0].id;
    const u = await h.app.inject({ method: "PATCH", url: `/api/packs/${id}`, headers: auth, payload: { status: "finished" } });
    expect(u.statusCode, u.body).toBe(200);
    expect(u.json().pack.status).toBe("finished");
    const again = await h.app.inject({ method: "GET", url: `/api/packs/${id}`, headers: auth });
    expect(again.json().pack.status).toBe("finished");
    await h.app.inject({ method: "PATCH", url: `/api/packs/${id}`, headers: auth, payload: { status: "active" } });
  });

  it("edits reminder times and turns the expiry reminder off", async () => {
    const id = (await h.app.inject({ method: "GET", url: "/api/cabinet", headers: auth })).json().packs[0].id;
    const u = await h.app.inject({ method: "PATCH", url: `/api/packs/${id}`, headers: auth, payload: { expiryReminder: false, schedule: { times: ["07:30"] } } });
    expect(u.json().pack.expiryReminder).toBe(false);
    expect(u.json().pack.schedules[0].times).toEqual(["07:30"]);
  });

  it("marks a dose taken once, keeps taken over a later snooze, and can undo", async () => {
    const id = (await h.app.inject({ method: "GET", url: "/api/cabinet", headers: auth })).json().packs[0].id;
    const at = new Date(Date.now() - 3600_000).toISOString();
    for (let i = 0; i < 3; i++) {
      const r = await h.app.inject({ method: "POST", url: `/api/packs/${id}/doses`, headers: auth, payload: { scheduledFor: at, action: "taken" } });
      expect(r.statusCode, r.body).toBe(200);
    }
    await h.app.inject({ method: "POST", url: `/api/packs/${id}/doses`, headers: auth, payload: { scheduledFor: at, action: "snoozed" } });
    let doses = (await h.app.inject({ method: "GET", url: "/api/doses", headers: auth })).json().doses;
    expect(doses).toHaveLength(1);
    expect(doses[0].action).toBe("taken");
    await h.app.inject({ method: "POST", url: `/api/packs/${id}/doses`, headers: auth, payload: { scheduledFor: at, action: "undo" } });
    doses = (await h.app.inject({ method: "GET", url: "/api/doses", headers: auth })).json().doses;
    expect(doses).toHaveLength(0);
  });

  it("refuses a dose time far from today", async () => {
    const id = (await h.app.inject({ method: "GET", url: "/api/cabinet", headers: auth })).json().packs[0].id;
    const r = await h.app.inject({ method: "POST", url: `/api/packs/${id}/doses`, headers: auth, payload: { scheduledFor: "2020-01-01T08:00:00Z", action: "taken" } });
    expect(r.statusCode).toBe(422);
    expect(r.json().code).toBe("invalid_time");
  });

  it("removes a pack", async () => {
    const id = (await h.app.inject({ method: "GET", url: "/api/cabinet", headers: auth })).json().packs[0].id;
    const d = await h.app.inject({ method: "DELETE", url: `/api/packs/${id}`, headers: auth });
    expect(d.statusCode).toBe(200);
    const cab = await h.app.inject({ method: "GET", url: "/api/cabinet", headers: auth });
    expect(cab.json().packs.find((p: { id: string }) => p.id === id)).toBeUndefined();
  });

  it("a signed-out save is a 401, never a silent failure", async () => {
    const r = await h.app.inject({ method: "POST", url: "/api/packs", headers: { "x-device-id": "dev-x" }, payload: { snapId, checkinEnabled: false } });
    expect(r.statusCode).toBe(401);
  });
});

describe("client error log", () => {
  it("stores a short code and refuses free text", async () => {
    const ok = await h.app.inject({ method: "POST", url: "/api/client-errors", headers: { "x-device-id": "device-test-err1" }, payload: { code: "K-SAVE-500", screen: "add_to_cabinet", action: "SAVE", status: 500, appVersion: "1.0.4" } });
    expect(ok.statusCode, ok.body).toBe(200);
    const bad = await h.app.inject({ method: "POST", url: "/api/client-errors", headers: { "x-device-id": "device-test-err1" }, payload: { code: "Fixturol 250mg failed", screen: "add_to_cabinet", action: "SAVE" } });
    expect(bad.statusCode).toBe(400);
    const rows = h.db.tables.get("clientError") ?? [];
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain("Fixturol");
  });
});
