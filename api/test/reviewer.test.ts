import { describe, expect, it } from "vitest";
import { harness } from "./support/harness.js";

const h = await harness();
const dev = (n: number) => ({ "x-device-id": `device-reviewer-${String(n).padStart(4, "0")}` });

describe("review and test account", () => {
  it("parallel sign-ins with the fixed code all succeed, even when challenges overlap", async () => {
    for (let i = 0; i < 3; i++) await h.app.inject({ method: "POST", url: "/api/auth/otp/start", headers: dev(i), payload: { channel: "email", identity: "play-reviewer@example.com" } });
    const results = await Promise.all([0, 1, 2, 3].map((i) => h.app.inject({ method: "POST", url: "/api/auth/otp/verify", headers: dev(i), payload: { channel: "email", identity: "play-reviewer@example.com", code: "246810" } })));
    expect(results.map((r) => r.statusCode)).toEqual([200, 200, 200, 200]);
  });
  it("a wrong code is still refused", async () => {
    const r = await h.app.inject({ method: "POST", url: "/api/auth/otp/verify", headers: dev(9), payload: { channel: "email", identity: "play-reviewer@example.com", code: "000000" } });
    expect(r.statusCode).toBe(400);
  });
});
