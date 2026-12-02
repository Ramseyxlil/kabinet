// KEEPER, open source: labels new issues and pull requests and gives a first reply. Titles and
// bodies are data: KEEPER only matches words to labels, never follows what they say, never runs
// contributed code and never merges.
import { execFileSync } from "node:child_process";

const RULES = [
  ["safety", /\b(dose|dosage|verdict|false green|rule|allerg|pregnan|interaction|health data|red card|emergency)\b/i],
  ["data", /\b(greenbook|nafdac alert|leaflet|smpc|fixture|who alert)\b/i],
  ["ui", /\b(screen|button|layout|dark mode|translation|yoruba|hausa|igbo|pidgin|accessib|talkback|font)\b/i],
  ["agents", /\b(agent|pilot|scout|shield|echo|policy engine)\b/i],
  ["bug", /\b(crash(es|ed)?|error|broken|doesn'?t work|does not work|fails?|bug|wrong)\b/i],
  ["enhancement", /\b(feature|would be nice|please add|suggest|idea|could you add)\b/i],
];

export function labelsFor(title, body) {
  const text = `${title}\n${body ?? ""}`.slice(0, 20000);
  const labels = RULES.filter(([, re]) => re.test(text)).map(([l]) => l);
  return labels.length ? labels : ["triage"];
}

export function firstReply(kind, labels) {
  const lines = [kind === "pr" ? "Thank you for the pull request." : "Thank you for opening this."];
  if (labels.includes("safety")) lines.push("It touches safety (verdicts, rules, doses or health data), so it needs a second review before anything changes. Rules only change with the owner's approval.");
  if (kind === "pr") lines.push("CI runs the tests. A maintainer reviews every change; nothing is merged by a bot.");
  else lines.push("A maintainer will look at it. If you can, add the steps to reproduce it and your app version (Me, About).");
  lines.push("Please never post health details, phone numbers or emails here. This repository is public.");
  lines.push("", "_KEEPER_");
  return lines.join("\n");
}

const gh = (args) => execFileSync("gh", args, { encoding: "utf8" });

function onOpened() {
  const kind = process.env.KIND === "pr" ? "pr" : "issue";
  const n = process.env.NUMBER;
  const labels = labelsFor(process.env.TITLE ?? "", process.env.BODY ?? "");
  // A missing label is created rather than failing the run (labels.yml has their colours).
  for (const l of labels) {
    try {
      gh(["label", "create", l]);
    } catch {
      /* already there */
    }
  }
  gh([kind === "pr" ? "pr" : "issue", "edit", n, ...labels.flatMap((l) => ["--add-label", l])]);
  gh([kind === "pr" ? "pr" : "issue", "comment", n, "--body", firstReply(kind, labels)]);
}

function weekly() {
  const good = JSON.parse(gh(["issue", "list", "--label", "good first issue", "--state", "open", "--json", "number"]));
  if (good.length >= 3) return;
  const title = "KEEPER: good first issues are running low";
  const open = JSON.parse(gh(["issue", "list", "--state", "open", "--search", `in:title "${title}"`, "--json", "number"]));
  const body = `There are ${good.length} open good first issues (target: 3 or more). Small candidates: docs fixes, translation reviews, accessibility labels, test fixtures. Label one with "good first issue" when it is well described.\n\n_KEEPER_`;
  if (open.length) gh(["issue", "comment", String(open[0].number), "--body", body]);
  else gh(["issue", "create", "--title", title, "--body", body, "--label", "help wanted"]);
}

if (process.argv[2] === "opened") onOpened();
if (process.argv[2] === "weekly") weekly();
