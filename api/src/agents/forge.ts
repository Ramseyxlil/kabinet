// FORGE releases on its own (owner's decision, 4 Dec 2026). A release build on main that passed every
// test is uploaded to internal testing by GitHub Actions, then FORGE asks to release that same build
// to production at 100%. CORE (the checker) does not take FORGE's word for it: it reads the GitHub run
// itself and Play's tracks. For 48 hours after, FORGE watches crash-free users of the new version
// and, below 99.5%, rolls back by rebuilding the last good release with a higher version code.
import type { Db } from "../lib/db.js";
import { getState, setState } from "../lib/agents.js";
import { addMondayNote } from "../lib/mondayNotes.js";
import { act } from "./policy.js";

export const CRASH_FREE_MIN = 0.995;
export const WATCH_HOURS = 48;
/** Below this many households on the new version, a crash rate is noise: keep watching. */
export const MIN_HOUSEHOLDS = 20;
export const REPO = "Ramseyxlil/kabinet";

export type ForgeRelease = {
  versionCode: number;
  versionName: string;
  sha: string;
  runId: number;
  releasedAt: string;
  /** The production release before this one, to roll back to. */
  previous: { versionCode: number; sha: string | null } | null;
  status: "watching" | "kept" | "rolling_back" | "rolled_back";
  rollback?: boolean;
  watch?: { at: string; households: number; crashed: number; crashFree: number | null };
};
const KEY = "forge-release";

export type GithubJob = { name: string; status: string; conclusion: string | null };
export type ForgeDeps = {
  /** The run's jobs, read by CORE straight from GitHub. */
  jobs: (runId: number) => Promise<{ headSha: string; headBranch: string; event: string; jobs: GithubJob[] }>;
  /** Play's tracks: version codes per track. */
  tracks: () => Promise<Array<{ track: string; versionCodes: number[] }>>;
  promote: (versionCode: number, name: string, notes: string) => Promise<void>;
};

export async function githubRunJobs(runId: number): Promise<{ headSha: string; headBranch: string; event: string; jobs: GithubJob[] }> {
  const h = { accept: "application/vnd.github+json", "user-agent": "kabinet-forge" };
  const run = (await (await fetch(`https://api.github.com/repos/${REPO}/actions/runs/${runId}`, { headers: h, signal: AbortSignal.timeout(15_000) })).json()) as { head_sha: string; head_branch: string; event: string };
  const j = (await (await fetch(`https://api.github.com/repos/${REPO}/actions/runs/${runId}/jobs?per_page=100`, { headers: h, signal: AbortSignal.timeout(15_000) })).json()) as { jobs?: GithubJob[] };
  return { headSha: run.head_sha, headBranch: run.head_branch, event: run.event, jobs: j.jobs ?? [] };
}

/**
 * CORE's own read of the run: every job but FORGE's own finished green, and the gate jobs really ran
 * (fast tests, the crawler, the safety suite, the signed build, and at least 10 phone jobs). A
 * rollback build is the last good release's code again, so it needs the fast tests and the build only.
 */
export function runIsGreen(jobs: GithubJob[], rollback: boolean): { agree: boolean; why: string } {
  const others = jobs.filter((j) => !/^forge/i.test(j.name));
  const bad = others.filter((j) => j.status !== "completed" || !["success", "skipped"].includes(j.conclusion ?? ""));
  if (bad.length) return { agree: false, why: `not green: ${bad.map((j) => `${j.name} ${j.conclusion ?? j.status}`).join(", ").slice(0, 200)}` };
  const ok = (re: RegExp) => others.some((j) => re.test(j.name) && j.conclusion === "success");
  const need: Array<[string, RegExp]> = rollback ? [["fast tests", /^android test$/], ["signed build", /^signed build$/]] : [["fast tests", /^android test$/], ["crawler", /^tap every control/], ["safety suite", /^safety suite$/], ["signed build", /^signed build$/]];
  const missing = need.filter(([, re]) => !ok(re)).map(([n]) => n);
  if (missing.length) return { agree: false, why: `did not run: ${missing.join(", ")}` };
  const phones = others.filter((j) => /^(emulator|after release)/.test(j.name) && j.conclusion === "success").length;
  if (!rollback && phones < 10) return { agree: false, why: `only ${phones} phone jobs passed (at least 10 needed)` };
  return { agree: true, why: rollback ? "rollback build: fast tests and the signed build passed" : `every job passed, ${phones} phone jobs included` };
}

/** Releases a build that is on internal testing to production at 100%, after CORE's own checks. */
export async function forgeRelease(d: Db, deps: ForgeDeps, req: { versionCode: number; versionName: string; runId: number; sha: string; rollback?: boolean }): Promise<{ released: boolean; why: string }> {
  const run = await deps.jobs(req.runId);
  const green = runIsGreen(run.jobs, !!req.rollback);
  const prior = await getState<ForgeRelease | null>(d, KEY, null);
  let why = green.why;
  let agree = green.agree;
  if (agree && run.headSha !== req.sha) (agree = false), (why = "the run is for a different commit");
  if (agree && !req.rollback && !(run.headBranch === "main" && run.event === "workflow_dispatch")) (agree = false), (why = "release builds come only from main");
  if (agree && req.rollback && !(run.headBranch.startsWith("rollback/") && prior?.status === "rolling_back")) (agree = false), (why = "no rollback was asked for");
  const tracks = agree ? await deps.tracks() : [];
  const internal = tracks.find((t) => t.track === "internal")?.versionCodes ?? [];
  const prod = Math.max(0, ...(tracks.find((t) => t.track === "production")?.versionCodes ?? []));
  if (agree && !internal.includes(req.versionCode)) (agree = false), (why = `version ${req.versionCode} is not on internal testing`);
  if (agree && req.versionCode <= prod) (agree = false), (why = `production already has version ${prod}`);
  const r = await act(d, { agent: "FORGE", action: req.rollback ? "release.rollback" : "release.production", input: `version ${req.versionCode} (${req.versionName}) run ${req.runId}`, reason: why }, async () => {
    if (!agree) throw new Error(`CORE did not agree: ${why}`);
    await deps.promote(req.versionCode, `${req.versionName} (${req.versionCode})`, req.rollback ? "Fixes a problem in the last update." : "Improvements and fixes.");
    const next: ForgeRelease = {
      versionCode: req.versionCode,
      versionName: req.versionName,
      sha: req.sha,
      runId: req.runId,
      releasedAt: new Date().toISOString(),
      previous: req.rollback ? (prior?.previous ?? null) : prod ? { versionCode: prod, sha: prior?.versionCode === prod ? prior.sha : null } : null,
      status: req.rollback ? "rolled_back" : "watching",
      ...(req.rollback ? { rollback: true } : {}),
    };
    await setState(d, KEY, next);
    return { result: true, summary: `version ${req.versionCode} released to production at 100%` };
  });
  if (r.status === "done") {
    await addMondayNote(d, "FORGE", req.rollback ? "Rolled back" : "Released to production", [`Version ${req.versionName} (${req.versionCode}) is on production at 100%. ${green.why}.`]);
    return { released: true, why: green.why };
  }
  return { released: false, why: r.status === "failed" ? why : r.reason };
}

export type CrashCount = (versionName: string, since: Date) => Promise<{ households: number; crashed: number }>;

/** Households on a version since a time, and those of them that crashed on it. */
export const crashCount = (d: Db): CrashCount => async (versionName, since) => {
  const on = await d.pushDevice.findMany({ where: { appVersion: versionName, lastSeenAt: { gte: since }, disabledAt: null }, select: { householdId: true }, distinct: ["householdId"] });
  const crashes = await d.clientError.findMany({ where: { appVersion: versionName, createdAt: { gte: since }, code: { startsWith: "K-CRASH-" }, householdId: { not: null } }, select: { householdId: true }, distinct: ["householdId"] });
  return { households: on.length, crashed: crashes.length };
};

/**
 * The hourly watch. Within 48 hours of a release: crash-free users below 99.5% (with enough
 * households to mean something) asks GitHub to roll back. Returns what GitHub should do.
 */
export async function forgeWatch(d: Db, count: CrashCount): Promise<{ status: string; crashFree?: number | null; households?: number; rollbackTo?: { versionCode: number; sha: string | null; branch: string; newVersionCode: number } }> {
  const rel = await getState<ForgeRelease | null>(d, KEY, null);
  if (!rel) return { status: "nothing released yet" };
  if (rel.status === "rolling_back" && rel.previous) {
    // GitHub has not picked it up yet (or is building): say it again.
    return { status: "rolling_back", rollbackTo: { ...rel.previous, branch: `rollback/${rel.versionCode}`, newVersionCode: rel.versionCode + 1 } };
  }
  if (rel.status !== "watching") return { status: rel.status };
  const since = new Date(rel.releasedAt);
  const c = await count(rel.versionName, since);
  const crashFree = c.households ? 1 - c.crashed / c.households : null;
  rel.watch = { at: new Date().toISOString(), households: c.households, crashed: c.crashed, crashFree };
  const over = Date.now() - since.getTime() > WATCH_HOURS * 3_600_000;
  if (crashFree !== null && c.households >= MIN_HOUSEHOLDS && crashFree < CRASH_FREE_MIN && rel.previous) {
    const r = await act(d, { agent: "FORGE", action: "release.rollback", input: `version ${rel.versionCode} back to ${rel.previous.versionCode}`, reason: `crash-free ${(crashFree * 100).toFixed(2)}% of ${c.households} households (needs ${CRASH_FREE_MIN * 100}%)` }, async () => {
      rel.status = "rolling_back";
      await setState(d, KEY, rel);
      return { result: true, summary: "rollback started" };
    });
    if (r.status === "done") {
      await addMondayNote(d, "FORGE", "Rolling back a release", [`Version ${rel.versionName} (${rel.versionCode}): crash-free ${(crashFree * 100).toFixed(2)}% of ${c.households} households, under ${CRASH_FREE_MIN * 100}%. Rebuilding version ${rel.previous.versionCode}'s code as ${rel.versionCode + 1}.`]);
      return { status: "rolling_back", crashFree, households: c.households, rollbackTo: { ...rel.previous, branch: `rollback/${rel.versionCode}`, newVersionCode: rel.versionCode + 1 } };
    }
  }
  if (over) rel.status = "kept";
  await setState(d, KEY, rel);
  if (over) await addMondayNote(d, "FORGE", "Release kept", [`Version ${rel.versionName} (${rel.versionCode}) passed its 48-hour watch: ${crashFree === null ? "no households yet" : `${(crashFree * 100).toFixed(2)}% crash-free across ${c.households} households`}.`]);
  return { status: rel.status, crashFree, households: c.households };
}
