// Spend over budget is handled without the owner (4 Dec 2026). When Azure spend is heading over the
// monthly budget, PATCH pauses the non-essential paid features until the next month, with CORE's
// second check, and says so in the Monday report. Never anything that recall alerts or verdicts
// depend on: snaps, checks, alerts, reminders and the Greenbook keep running. Undo turns them back on.
import type { Db } from "../lib/db.js";
import { getState, setState } from "../lib/agents.js";
import { getControls, saveControls, type AppControls, type Feature } from "../lib/appControls.js";
import { act, registerUndo } from "./policy.js";
import { addMondayNote } from "../lib/mondayNotes.js";

/** Paid features that nothing safety-related depends on, cheapest to lose first. */
export const NON_ESSENTIAL_COSTS: readonly Feature[] = ["weekly_voice_digest", "voice_first", "ask_kabinet"];
const month = (now = new Date()) => now.toISOString().slice(0, 7);
type Held = { month: string; flags: Feature[] };

async function setFlags(d: Db, flags: Feature[], on: boolean): Promise<void> {
  const c = await getControls(d, 0);
  const features = { ...c.features };
  for (const f of flags) features[f] = { ...features[f], on };
  await saveControls(d, { ...c, features } as AppControls);
}

registerUndo("budget_shrink", async (d, u) => {
  await setFlags(d, (u.flags as Feature[]) ?? [], true);
  await setState(d, "patch-budget-held", null);
  return "paused features back on";
});

/**
 * Called by PATCH's ops tick with the month's projected spend. Over budget: pause the non-essential
 * paid features that are on. In a new month: turn back on what was paused last month.
 */
export async function budgetGuard(d: Db, projected: number, budget: number): Promise<{ paused: Feature[]; restored: Feature[] }> {
  const held = await getState<Held | null>(d, "patch-budget-held", null);
  if (held && held.month !== month()) {
    await act(d, { agent: "PATCH", action: "cost.shrink", input: held.flags.join(", "), reason: "new month: features paused for the budget are back on" }, async () => {
      await setFlags(d, held.flags, true);
      await setState(d, "patch-budget-held", null);
      return { result: true, summary: `back on: ${held.flags.join(", ")}` };
    });
    await addMondayNote(d, "PATCH", "Features back on", [`New month: ${held.flags.join(", ")} are on again.`]);
    return { paused: [], restored: held.flags };
  }
  if (projected <= budget || held) return { paused: [], restored: [] };
  const c = await getControls(d, 0);
  const flags = NON_ESSENTIAL_COSTS.filter((f) => c.features[f]?.on);
  if (!flags.length) return { paused: [], restored: [] };
  const r = await act(d, { agent: "PATCH", action: "cost.shrink", input: flags.join(", "), reason: `projected $${projected.toFixed(2)} against a $${budget} budget` }, async () => {
    await setFlags(d, flags, false);
    await setState(d, "patch-budget-held", { month: month(), flags } satisfies Held);
    return { result: true, summary: `paused until next month: ${flags.join(", ")}`, undo: { kind: "budget_shrink", flags } };
  });
  if (r.status !== "done") return { paused: [], restored: [] };
  await addMondayNote(d, "PATCH", "Spend over budget: paused non-essential features", [
    `Projected for the month: $${projected.toFixed(2)}. Budget: $${budget}.`,
    `Paused until next month: ${flags.join(", ")}. Checks, verdicts, recall alerts and reminders are untouched. Undo in Mission control turns them back on.`,
  ]);
  return { paused: flags, restored: [] };
}
