// LENS, quality: production exceptions from Application Insights become GitHub issues with the
// error, where it happened and how often. No personal data: messages and stacks are scrubbed, and
// custom properties (which can hold ids) are never read.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const SCRUB = [
  [/[\w.+-]+@[\w-]+\.[\w.-]+/g, "<email>"],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<id>"],
  [/\+?\d[\d\s-]{8,}\d/g, "<number>"],
  [/\b(eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/g, "<token>"],
  [/\b(Bearer|key|token|code|sig|password)[=: ]+\S+/gi, "$1=<redacted>"],
  [/\b[A-Za-z0-9+/]{32,}={0,2}/g, "<secret>"],
];

export function scrub(s) {
  let out = String(s ?? "");
  for (const [re, by] of SCRUB) out = out.replace(re, by);
  return out.slice(0, 1500);
}

export const keyOf = (problemId) => createHash("sha256").update(String(problemId)).digest("hex").slice(0, 10);

/** rows: { problemId, type, message, count, role, operation, firstSeen, lastSeen, stack } */
export function issuesFrom(rows, minCount = 3) {
  return rows
    .filter((r) => Number(r.count) >= minCount)
    .map((r) => {
      const key = keyOf(r.problemId);
      return {
        key,
        title: `LENS ${key}: ${scrub(r.type).slice(0, 60)} in ${scrub(r.operation || r.role).slice(0, 60)}`,
        body: [
          `**What:** ${scrub(r.type)}`,
          `**Where:** ${scrub(r.role)} ${scrub(r.operation)}`,
          `**How often:** ${r.count} times in the last 24 hours (first seen ${r.firstSeen}, last ${r.lastSeen})`,
          "",
          "**Message (scrubbed):**",
          "```",
          scrub(r.message),
          "```",
          "**Top of the stack (scrubbed):**",
          "```",
          scrub(r.stack).split("\n").slice(0, 12).join("\n"),
          "```",
          "**Steps:** open Application Insights, Failures, and filter by this problem id hash. This issue holds no personal data by design.",
          "",
          `_Opened by LENS. Key \`${key}\`._`,
        ].join("\n"),
      };
    });
}

const gh = (args) => execFileSync("gh", args, { encoding: "utf8" });

function main(file) {
  const rows = JSON.parse(readFileSync(file, "utf8"));
  const open = JSON.parse(gh(["issue", "list", "--label", "lens", "--state", "open", "--limit", "200", "--json", "number,title"]));
  for (const i of issuesFrom(rows)) {
    const existing = open.find((o) => o.title.includes(i.key));
    if (existing) gh(["issue", "comment", String(existing.number), "--body", `Still happening: ${i.body.split("\n")[2]}`]);
    else gh(["issue", "create", "--title", i.title, "--body", i.body, "--label", "lens", "--label", "bug"]);
  }
}

if (process.argv[2]) main(process.argv[2]);
