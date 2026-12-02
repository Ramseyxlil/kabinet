// FORGE, releases: the yearly Play target SDK rule. Google Play requires new app updates to target
// a recent Android API level from 31 August each year; FORGE opens an issue 60 days before.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

/** The API level Play requires for updates on a date: the year minus 1990 from 31 August (2026 needs 36). */
export function requiredTargetSdk(date = new Date()) {
  const y = date.getUTCFullYear();
  const deadline = Date.UTC(y, 7, 31);
  return date.getTime() >= deadline ? y - 1990 : y - 1991;
}

/** What FORGE should say for a target SDK on a date, or null when nothing is due. */
export function sdkNotice(targetSdk, date = new Date()) {
  const y = date.getUTCFullYear();
  const now = requiredTargetSdk(date);
  if (targetSdk < now) return { title: `FORGE: raise targetSdk to ${now} now`, body: `Play already requires API ${now} for updates; the app targets ${targetSdk}.` };
  const deadline = Date.UTC(y, 7, 31);
  const next = y - 1990;
  if (targetSdk < next && deadline - date.getTime() <= 60 * 86_400_000 && date.getTime() < deadline) return { title: `FORGE: raise targetSdk to ${next} before 31 August ${y}`, body: `Play will require API ${next} for updates from 31 August ${y}; the app targets ${targetSdk}. Update compileSdk and targetSdk, run the emulator matrix, and release to testing first.` };
  return null;
}

function main() {
  const gradle = readFileSync("app/android/app/build.gradle.kts", "utf8");
  const target = Number(gradle.match(/targetSdk\s*=\s*(\d+)/)?.[1] ?? 0);
  const n = sdkNotice(target);
  if (!n) return console.log(`targetSdk ${target} is fine`);
  const gh = (args) => execFileSync("gh", args, { encoding: "utf8" });
  const open = JSON.parse(gh(["issue", "list", "--state", "open", "--search", `in:title "${n.title}"`, "--json", "number"]));
  if (!open.length) gh(["issue", "create", "--title", n.title, "--body", `${n.body}\n\n_FORGE_`, "--label", "forge"]);
}

if (process.argv[2] === "sdk") main();
