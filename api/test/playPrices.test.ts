// Play price editing: owner only, typed confirmation, audited, and the paywall stays off.
import { beforeAll, describe, expect, it } from "vitest";
import { harness } from "./support/harness.js";
import { setAdminVerifier } from "../src/auth.js";
import { setSecretOverride } from "../src/lib/azure.js";
import { setPlayClient, type PlanPrice } from "../src/lib/play.js";
import { getControls } from "../src/lib/appControls.js";

const h = await harness();
const as = (email: string) => {
  setAdminVerifier(async () => ({ oid: `oid-${email}`, email, name: email }));
  return { authorization: "Bearer admin-token" };
};
const prices = new Map<string, PlanPrice>([["monthly:NG", { basePlanId: "monthly", regionCode: "NG", currencyCode: "NGN", amount: 1500 }]]);

beforeAll(async () => {
  setSecretOverride("admin-emails", "owner@example.org");
  setSecretOverride("admin-oids", "");
  setPlayClient({
    getSubscription: async () => { throw new Error("unused"); },
    acknowledge: async () => {},
    revokeAndRefund: async () => {},
    listSubscriptions: async () => ({ status: 200, products: ["family_care"] }),
    getPrices: async () => [...prices.values()],
    setPrice: async (_p, basePlanId, regionCode, amount, currencyCode) => {
      const before = prices.get(`${basePlanId}:${regionCode}`) ?? null;
      const after = { basePlanId, regionCode, currencyCode, amount };
      prices.set(`${basePlanId}:${regionCode}`, after);
      return { before, after };
    },
  });
  await h.app.inject({ method: "POST", url: "/api/admin/v2/roles", headers: as("owner@example.org"), payload: { email: "help@example.org", role: "support" } });
});

describe("Play prices", () => {
  it("support cannot read or change prices", async () => {
    const s = as("help@example.org");
    expect((await h.app.inject({ method: "GET", url: "/api/admin/v2/money/prices", headers: s })).statusCode).toBe(403);
    expect((await h.app.inject({ method: "PUT", url: "/api/admin/v2/money/prices", headers: s, payload: { basePlanId: "monthly", regionCode: "NG", currencyCode: "NGN", amount: 2000, confirm: "NGN 2000" } })).statusCode).toBe(403);
  });

  it("the owner must type the new price, the change is audited, and the paywall stays off", async () => {
    const o = as("owner@example.org");
    expect((await h.app.inject({ method: "GET", url: "/api/admin/v2/money/prices", headers: o })).json().prices[0].amount).toBe(1500);
    const wrong = await h.app.inject({ method: "PUT", url: "/api/admin/v2/money/prices", headers: o, payload: { basePlanId: "monthly", regionCode: "NG", currencyCode: "NGN", amount: 2000, confirm: "yes" } });
    expect(wrong.statusCode).toBe(400);
    expect(prices.get("monthly:NG")!.amount).toBe(1500);
    const ok = await h.app.inject({ method: "PUT", url: "/api/admin/v2/money/prices", headers: o, payload: { basePlanId: "monthly", regionCode: "NG", currencyCode: "NGN", amount: 2000, confirm: "NGN 2000" } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().before.amount).toBe(1500);
    expect(prices.get("monthly:NG")!.amount).toBe(2000);
    const log = await h.db.auditLog.findMany({ where: { action: "billing.price" } });
    expect(log[0]).toMatchObject({ actor: "owner@example.org", target: "family_care/monthly/NG" });
    expect((await getControls(h.db as never, 0)).features.paywall_family_care.on).toBe(false);
  });
});
