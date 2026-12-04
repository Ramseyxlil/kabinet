// The agents that run on the Functions scheduler and are new in v2.0: SHIELD, ECHO, PROBE, COIN
// and PATCH's credit warning. Each acts only through act(), so the policy engine, CORE's second
// check and the action log apply. None of them lets text from users steer it: ECHO picks a help
// article by word overlap in code, never by asking a model what the ticket wants.
import type { Db } from "../lib/db.js";
import { getState, setState } from "../lib/agents.js";
import { js, pj } from "../lib/json.js";
import { decideVerdict, type VerdictInput } from "../lib/verdict.js";
import { HELP_DOCS } from "../l10n/helpDocs.js";
import { EMERGENCY_CARD, isEmergency } from "../services/emergency.js";
import { act, authorize, registerUndo, setControl, undoAction } from "./policy.js";
import { retractAlert } from "../lib/alertActions.js";
import { notePilot } from "./core.js";
import { looksLikeInjection } from "./untrusted.js";
import { isTest, testTraffic } from "../lib/testTraffic.js";

const hours = (n: number) => new Date(Date.now() - n * 3_600_000);

// ---------------- SHIELD ----------------

export const SHIELD_LIMITS = { invitesPerDay: 15, ticketsPerDay: 8, restrictHours: 24 };

registerUndo("restriction", async (d, u) => {
  await d.restriction.updateMany({ where: { id: String(u.id), liftedAt: null }, data: { liftedAt: new Date() } });
  return "restriction lifted";
});

export async function activeRestriction(d: Db, memberId: string, kind: string) {
  return d.restriction.findFirst({ where: { memberId, kind, liftedAt: null, until: { gt: new Date() } } });
}

/** Temporary restrictions for invite floods and ticket floods, with the reason shown and an appeal. */
export async function shieldTick(d: Db): Promise<{ restricted: number }> {
  let restricted = 0;
  const since = hours(24);
  const restrict = async (memberId: string, kind: string, reason: string) => {
    if (await activeRestriction(d, memberId, kind)) return;
    // Maker-checker: CORE recounts this one account directly; a restriction needs both counts over the limit.
    const recount = kind === "invites" ? await d.familyInvite.count({ where: { createdBy: memberId, createdAt: { gte: since } } }) : await d.supportTicket.count({ where: { memberId, createdAt: { gte: since } } });
    const limit = kind === "invites" ? SHIELD_LIMITS.invitesPerDay : SHIELD_LIMITS.ticketsPerDay;
    if (recount <= limit) return;
    const r = await act(d, { agent: "SHIELD", action: "restrict.temporary", input: `member ${memberId.slice(0, 8)} ${kind}`, reason }, async () => {
      const row = await d.restriction.create({ data: { memberId, kind, reason, until: new Date(Date.now() + SHIELD_LIMITS.restrictHours * 3_600_000), createdBy: "SHIELD" } });
      return { result: row.id, summary: `${kind} restricted for ${SHIELD_LIMITS.restrictHours} hours`, undo: { kind: "restriction", id: row.id } };
    });
    if (r.status === "done") restricted++;
  };
  const invites = await d.familyInvite.findMany({ where: { createdAt: { gte: since } } });
  const byMember = new Map<string, number>();
  for (const i of invites) byMember.set(i.createdBy, (byMember.get(i.createdBy) ?? 0) + 1);
  for (const [m, n] of byMember) if (n > SHIELD_LIMITS.invitesPerDay) await restrict(m, "invites", `${n} family invites in 24 hours. Invites are paused for a day to stop spam.`);
  const tickets = await d.supportTicket.findMany({ where: { createdAt: { gte: since } } });
  const byAuthor = new Map<string, number>();
  for (const t of tickets) if (t.memberId) byAuthor.set(t.memberId, (byAuthor.get(t.memberId) ?? 0) + 1);
  for (const [m, n] of byAuthor) if (n > SHIELD_LIMITS.ticketsPerDay) await restrict(m, "support", `${n} support messages in 24 hours. New messages are paused for a day.`);
  return { restricted };
}

/** A permanent ban: restrictions with this end date. Bans cover invites and support messages only,
 * never anyone's medicines, checks, reminders or recall alerts. */
export const BAN_UNTIL = new Date("2100-01-01T00:00:00Z");
/** Restrictions in 30 days that make SHIELD ban an account for good. */
export const BAN_AFTER = 3;

registerUndo("ban", async (d, u) => {
  await d.restriction.updateMany({ where: { id: { in: (u.ids as string[]) ?? [] }, liftedAt: null }, data: { liftedAt: new Date() } });
  return "ban lifted";
});

/**
 * Permanent bans, decided by SHIELD with CORE as checker: an account restricted BAN_AFTER times in
 * 30 days loses invites and support messages for good. CORE recounts the restrictions on its own
 * before anything happens. The reason is shown and the appeal button stays.
 */
export async function shieldBans(d: Db): Promise<{ banned: number }> {
  let banned = 0;
  const since = hours(24 * 30);
  const recent = await d.restriction.findMany({ where: { createdAt: { gte: since }, createdBy: "SHIELD", until: { lt: BAN_UNTIL } } });
  const byMember = new Map<string, number>();
  for (const r of recent) byMember.set(r.memberId, (byMember.get(r.memberId) ?? 0) + 1);
  for (const [memberId, n] of byMember) {
    if (n < BAN_AFTER) continue;
    if (await d.restriction.findFirst({ where: { memberId, until: { gte: BAN_UNTIL } } })) continue;
    // Checker: CORE counts again, separately, including restrictions lifted on appeal (which do not count).
    const recount = await d.restriction.count({ where: { memberId, createdAt: { gte: since }, createdBy: "SHIELD", NOT: { appealStatus: "upheld" } } });
    if (recount < BAN_AFTER) continue;
    const reason = `${recount} restrictions for spam in 30 days. Invites and support messages are closed for this account. Your medicines, checks, reminders and recall alerts are not affected. You can appeal.`;
    const r = await act(d, { agent: "SHIELD", action: "ban.permanent", input: `member ${memberId.slice(0, 8)}`, reason: `${recount} restrictions in 30 days` }, async () => {
      const ids: string[] = [];
      for (const kind of ["invites", "support"]) ids.push((await d.restriction.create({ data: { memberId, kind, reason, until: BAN_UNTIL, createdBy: "SHIELD" } })).id);
      return { result: ids, summary: "banned from invites and support messages", undo: { kind: "ban", ids } };
    });
    if (r.status === "done") banned++;
  }
  return { banned };
}

/**
 * SHIELD reviews every appeal itself, with CORE's second check (appeal.decide is level 2):
 * - a temporary restriction is lifted when nothing more happened since; otherwise the appeal is
 *   turned down and the restriction simply runs out (at most a day);
 * - a ban's appeal is looked at once 7 days have passed since the ban: lifted if it is the
 *   account's first ban, turned down if the account was banned before.
 * The person sees the outcome in Me, Account.
 */
export async function shieldAppeals(d: Db): Promise<{ upheld: number; declined: number; toOwner: number }> {
  let upheld = 0;
  let declined = 0;
  for (const r of await d.restriction.findMany({ where: { appealStatus: "pending", liftedAt: null } })) {
    const since = r.createdAt;
    const ban = r.until >= BAN_UNTIL;
    let lift: boolean;
    let why: string;
    if (ban) {
      const earlierBans = await d.restriction.count({ where: { memberId: r.memberId, until: { gte: BAN_UNTIL }, kind: r.kind, createdAt: { lt: since } } });
      const quiet = Date.now() - since.getTime() >= 7 * 86_400_000;
      if (!quiet) continue; // looked at again once 7 days have passed
      lift = earlierBans === 0;
      why = lift ? "first ban and 7 quiet days since, so the appeal is upheld" : "this account was banned before, so the ban stays";
    } else {
      // Strictly after the restriction: the flood that caused it can share its millisecond.
      const still = r.kind === "invites" ? await d.familyInvite.count({ where: { createdBy: r.memberId, createdAt: { gt: since } } }) : await d.supportTicket.count({ where: { memberId: r.memberId, createdAt: { gt: since } } });
      lift = still === 0;
      why = lift ? "Nothing more since the restriction, so the appeal is upheld" : `${still} more since the restriction, so it runs out on its own`;
    }
    const a = await act(d, { agent: "SHIELD", action: "appeal.decide", input: `restriction ${r.id.slice(0, 8)}`, reason: why }, async () => {
      if (lift) {
        const ids = ban ? (await d.restriction.findMany({ where: { memberId: r.memberId, until: { gte: BAN_UNTIL }, liftedAt: null } })).map((x) => x.id) : [r.id];
        await d.restriction.updateMany({ where: { id: { in: ids } }, data: { appealStatus: "upheld", appealDecidedBy: "SHIELD+CORE", liftedAt: new Date() } });
        return { result: true, summary: ban ? "appeal upheld, ban lifted" : "appeal upheld, restriction lifted" };
      }
      await d.restriction.update({ where: { id: r.id }, data: { appealStatus: "declined", appealDecidedBy: "SHIELD+CORE" } });
      return { result: false, summary: "appeal declined" };
    });
    if (a.status === "done") (lift ? upheld++ : declined++);
  }
  return { upheld, declined, toOwner: 0 };
}

// ---------------- ECHO ----------------

const STOP = new Set("the a an and or to of in on for is are my me i it this that how do does what why when can with be not you your we our at from have has was".split(" "));
const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)));

/** The help article that best matches a ticket, or null below a minimum overlap. */
export function bestHelp(text: string): (typeof HELP_DOCS)[number] | null {
  const w = words(text);
  let best: { doc: (typeof HELP_DOCS)[number]; score: number } | null = null;
  for (const doc of HELP_DOCS) {
    const dw = words(`${doc.title} ${doc.title} ${doc.text}`);
    let score = 0;
    for (const x of w) if (dw.has(x)) score++;
    if (!best || score > best.score) best = { doc, score };
  }
  return best && best.score >= 2 ? best.doc : null;
}

const PRIVACY = /\b(delete|deletion|erase|export|my data|privacy|ndpa|consent|remove my account)\b/i;
const ABUSE = /\b(harass|harassment|abuse|threat|spam|stalk|scam)\b/i;
const MEDICAL = /\b(doses?|dosage|how much|how many|should i take|can i take|side effects?|pregnan\w*|breast\s?feed\w*|symptoms?|pain|fever|sick|safe (?:for|in|during|with))\b/i;

type Reply = { by: string; at: string; body: string; tag?: string };

/** ECHO's answer when no help article fits: where things are in the app, and how to say more. */
export const GENERAL_REPLY = [
  "Thank you for writing. Here is where most things are in Kabinet:",
  "Check a medicine: the Snap button in the middle. Your medicines and reminders: Cabinet and Today. Family Care and the people you look after: Family. Your account, language, privacy, pharmacies near you and help: Me.",
  "Every error in the app shows a short code starting with K-. If you saw one, reply with it and we will tell you what happened and what to do.",
  "For anything about a medicine itself, please ask your pharmacist or doctor.",
].join("\n\n");

/** ECHO's checker: never a dose or amount; a help answer must share a word with the article's title too. */
export function echoChecker(ticket: string, reply: string, tag: string): { agree: boolean; why: string } {
  if (/\b\d+(\.\d+)?\s?(mg|ml|mcg|g|tablets?|caps(ules)?|drops?|teaspoons?)\b/i.test(reply)) return { agree: false, why: "the reply names an amount" };
  if (tag.startsWith("help:")) {
    const doc = HELP_DOCS.find((h) => h.key === tag.slice(5));
    const w = words(ticket);
    const hits = doc ? [...words(doc.title)].filter((x) => w.has(x)).length : 0;
    if (!hits) return { agree: false, why: "the ticket does not share a word with the article's title" };
  }
  return { agree: true, why: "checked" };
}

/**
 * ECHO's answer to a message: the emergency card, a hand-off (privacy to VAULT, abuse to SHIELD),
 * "ask your pharmacist" for anything medical, the matching help article, or the general answer. Checked on
 * its own before it goes out (maker-checker): never an amount, and a help answer must still match
 * on the article's title. Used for tickets and for the live chat in the app.
 */
export function echoAnswer(text: string): { body: string; tag: string } {
  let body: string;
  let tag: string;
  if (isEmergency(text)) {
    body = `${EMERGENCY_CARD.en} If someone is in danger, call 112 now.`;
    tag = "emergency";
  } else if (PRIVACY.test(text)) {
    body = "Thank you. This is a privacy request, so it goes to our privacy team (VAULT). You can also export or delete everything yourself in Me, Privacy. We answer within 30 days, usually much sooner.";
    tag = "handoff:VAULT";
  } else if (ABUSE.test(text)) {
    body = "Thank you for telling us. Our trust and safety team (SHIELD) will look at this. If you are in danger, call 112.";
    tag = "handoff:SHIELD";
  } else if (MEDICAL.test(text)) {
    body = "Kabinet cannot give medical advice. Please ask your pharmacist or doctor about this. In the app, Ask Kabinet can show you what the leaflet says, word for word.";
    tag = "no_medical_advice";
  } else {
    const doc = bestHelp(text);
    if (!doc) {
      tag = "general";
      body = GENERAL_REPLY;
    } else {
      tag = `help:${doc.key}`;
      body = `${doc.title}: ${doc.text}\n\nIf this did not answer your question, reply here with a little more detail (which screen, and any code starting with K-) and we will answer that too.`;
    }
  }
  // Maker-checker: the reply is checked on its own before it goes out. No dose or amount may appear,
  // and a help answer must still match on a second, stricter read (title words); otherwise ECHO sends
  // the general answer, which always passes. ECHO answers everything itself (owner's decision, 4 Dec 2026).
  if (!echoChecker(text, body, tag).agree) {
    tag = "general";
    body = GENERAL_REPLY;
  }
  // A message that tries to instruct an agent is still just a message; it is marked for the owner to see.
  if (looksLikeInjection(text)) tag = `${tag};looks_like_instructions`;
  return { body, tag };
}

/** First replies to new tickets. ECHO never gives medical advice and never acts on what a ticket asks it to do. */
export async function echoTick(d: Db, limit = 20): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  const inc = (k: string) => (counts[k] = (counts[k] ?? 0) + 1);
  const open = await d.supportTicket.findMany({ where: { status: "open" }, orderBy: { createdAt: "asc" }, take: 100 });
  for (const t of open) {
    if (Object.values(counts).reduce((a, b) => a + b, 0) >= limit) break;
    const replies = pj<Reply[]>(t.replies, []);
    // New tickets, and open ones whose last message is from the person (ECHO answers every one).
    const last = replies[replies.length - 1];
    if (last && last.by === "ECHO") continue;
    const text = last ? last.body : `${t.subject}\n${t.body ?? ""}`;
    const { body, tag } = echoAnswer(text);
    const r = await act(d, { agent: "ECHO", action: tag.startsWith("handoff") ? "support.handoff" : "support.reply", input: `ticket ${t.id.slice(0, 8)}`, reason: tag }, async () => {
      replies.push({ by: "ECHO", at: new Date().toISOString(), body, tag });
      // Answered either way: VAULT and SHIELD pick up their hand-offs from the tag on their own runs.
      await d.supportTicket.update({ where: { id: t.id }, data: { replies: js(replies), status: "answered" } });
      return { result: tag, summary: tag };
    });
    if (r.status === "done") inc(tag.split(";")[0]!.split(":")[0]!);
  }
  return counts;
}

// ---------------- PROBE ----------------

/** A small nightly self-test of the verdict code in production. The full safety suite runs in CI. */
const day = 86_400_000;
const FIXTURES: Array<{ name: string; input: VerdictInput; want: "green" | "amber" | "red" }> = [
  { name: "unreadable number is never green", input: { nrnRead: false, product: null, packExpiry: null, hits: [] }, want: "amber" },
  { name: "not in Greenbook is amber", input: { nrnRead: true, product: null, packExpiry: new Date(Date.now() + 300 * day), hits: [] }, want: "amber" },
  { name: "registered and in date is green", input: { nrnRead: true, product: { nrn: "A4-1234", name: "Test", status: "Active", expiryDate: null }, packExpiry: new Date(Date.now() + 300 * day), hits: [], personName: "Ada" }, want: "green" },
  { name: "expired pack is red", input: { nrnRead: true, product: { nrn: "A4-1234", name: "Test", status: "Active", expiryDate: null }, packExpiry: new Date(Date.now() - day), hits: [] }, want: "red" },
  { name: "no expiry read is never green", input: { nrnRead: true, product: { nrn: "A4-1234", name: "Test", status: "Active", expiryDate: null }, packExpiry: null, hits: [] }, want: "amber" },
  { name: "a red rule hit is red", input: { nrnRead: true, product: { nrn: "A4-1234", name: "Test", status: "Active", expiryDate: null }, packExpiry: new Date(Date.now() + 300 * day), hits: [{ ruleId: "ALLERGY", severity: "red", text: { en: "x", pcm: "x" } }] as never }, want: "red" },
  { name: "an amber rule hit is not green", input: { nrnRead: true, product: { nrn: "A4-1234", name: "Test", status: "Active", expiryDate: null }, packExpiry: new Date(Date.now() + 300 * day), hits: [{ ruleId: "DUP", severity: "amber", text: { en: "x", pcm: "x" } }] as never }, want: "amber" },
];

export function probeFixtures(): Array<{ name: string; ok: boolean; got: string }> {
  return FIXTURES.map((f) => {
    const got = decideVerdict(f.input).verdict;
    return { name: f.name, ok: got === f.want, got };
  });
}

/** Share of green and red verdicts in the last day against the 28 days before. */
export async function verdictShift(d: Db): Promise<{ day: Record<string, number>; base: Record<string, number>; odd: string[] }> {
  // Load-test traffic (devices named loadtest-...) is never real use, so it never counts.
  // Test traffic (the review account, its devices, load-test and e2e devices) is never real use.
  const tt = await testTraffic(d);
  const real = (rows: { verdict: string | null; deviceId: string | null; householdId: string | null; memberId: string | null }[]) => rows.filter((r) => !isTest(tt, r));
  const select = { verdict: true, deviceId: true, householdId: true, memberId: true };
  const recent = real(await d.snap.findMany({ where: { createdAt: { gte: hours(24) }, verdict: { not: null } }, select }));
  const base = real(await d.snap.findMany({ where: { createdAt: { gte: hours(24 * 29), lt: hours(24) }, verdict: { not: null } }, select }));
  const share = (rows: { verdict: string | null }[]) => {
    const n = rows.length || 1;
    return { n: rows.length, green: rows.filter((r) => r.verdict === "green").length / n, red: rows.filter((r) => r.verdict === "red").length / n };
  };
  const a = share(recent);
  const b = share(base);
  const odd: string[] = [];
  if (a.n >= 30 && b.n >= 100) {
    if (a.green - b.green > 0.15) odd.push(`green rose from ${Math.round(b.green * 100)}% to ${Math.round(a.green * 100)}%`);
    if (a.red > 2 * b.red && a.red - b.red > 0.05) odd.push(`red rose from ${Math.round(b.red * 100)}% to ${Math.round(a.red * 100)}%`);
  }
  return { day: a, base: b, odd };
}

export async function probeNightly(d: Db, warn: (subject: string, lines: string[]) => Promise<void>): Promise<{ passed: number; failed: number; odd: string[] }> {
  const r = await act(d, { agent: "PROBE", action: "safety.run", input: `${FIXTURES.length} fixtures`, reason: "nightly" }, async () => {
    const res = probeFixtures();
    const shift = await verdictShift(d);
    return { result: { res, shift }, summary: `${res.filter((x) => x.ok).length}/${res.length} passed; ${shift.odd.join("; ") || "verdict mix normal"}` };
  });
  if (r.status !== "done") return { passed: 0, failed: 0, odd: [] };
  const failed = r.result.res.filter((x) => !x.ok);
  if (failed.length || r.result.shift.odd.length) {
    const lines = [...failed.map((f) => `Self-test failed: ${f.name} (got ${f.got})`), ...r.result.shift.odd.map((o) => `Odd verdict pattern: ${o}`)];
    await notePilot(d, "PROBE", lines.join(". "));
    await warn("Kabinet: PROBE found something", lines);
  }
  return { passed: r.result.res.length - failed.length, failed: failed.length, odd: r.result.shift.odd };
}

/**
 * After SCOUT publishes alerts on its own, two things mean something went wrong: red verdicts rising
 * sharply, or the newly published alerts matching an unusual number of saved packs (a misread number
 * hitting a popular product). Then PROBE pauses SCOUT, undoes its auto-approvals of the last 24 hours
 * and tells PILOT. Green rising is never caused by publishing alerts, so it is not a reason here.
 */
export const MASS_MATCH = { min: 50, share: 0.2 };
export async function probeAfterApprovals(d: Db, warn: (subject: string, lines: string[]) => Promise<void>): Promise<{ undone: number; paused: boolean }> {
  const recent = await d.agentAction.findMany({ where: { agent: "SCOUT", status: "done", createdAt: { gte: hours(24) } } });
  const published = recent.filter((r) => r.action === "alerts.auto_approve" || r.action === "alerts.backlog_approve");
  if (!published.length) return { undone: 0, paused: false };
  const shift = await verdictShift(d);
  const reasons = shift.odd.filter((o) => o.startsWith("red"));
  const ids = published.map((r) => r.inputSummary.replace(/^alert /, "")).filter(Boolean);
  const matched = ids.length ? await d.alertMatch.count({ where: { alertId: { in: ids }, createdAt: { gte: hours(24) } } }) : 0;
  const active = await d.pack.count({ where: { status: "active", deletedAt: null } });
  if (matched > Math.max(MASS_MATCH.min, MASS_MATCH.share * active)) reasons.push(`the alerts matched ${matched} saved packs out of ${active}`);
  if (!reasons.length) return { undone: 0, paused: false };
  const shiftOdd = reasons;
  const why = `after SCOUT's auto-approvals ${shiftOdd.join("; ")}`;
  await act(d, { agent: "PROBE", action: "agents.pause", input: "pause SCOUT", reason: why }, async () => {
    await setControl(d, { kind: "agent", agent: "PROBE" }, (c) => ({ ...c, paused: { ...c.paused, SCOUT: null } }), "pause");
    return { result: true, summary: "SCOUT paused", undo: { kind: "pause", agent: "SCOUT", before: "none" } };
  });
  let undone = 0;
  for (const r of published) {
    if (await d.agentAction.findFirst({ where: { undoOf: Number(r.id), status: "done" } })) continue;
    const u = await undoAction(d, BigInt(r.id), { agent: "PROBE" });
    if (u.ok) undone++;
  }
  const lines = [`I paused SCOUT and undid ${undone} alerts it published in the last day, because ${why}.`, "Look at Approvals and the alerts queue, then resume SCOUT in Agents."];
  await notePilot(d, "PROBE", lines[0]!, "SCOUT");
  await warn("Kabinet: SCOUT paused by PROBE", lines);
  return { undone, paused: true };
}

registerUndo("alert_approve", async (d, u) => {
  const r = await retractAlert(d, String(u.alertId), "undo", "Undone: the automatic approval was reversed");
  return `alert retracted, ${r.packs} packs updated`;
});

// ---------------- COIN ----------------

/** Warns once if Play notifications stopped while people are subscribed, and flags entitlements that outlived their subscription. */
export async function coinTick(d: Db, warn: (subject: string, lines: string[]) => Promise<void>): Promise<{ stale: boolean; mismatched: number }> {
  const may = await authorize(d, "COIN", "billing.reconcile");
  if (!may.allowed) return { stale: false, mismatched: 0 };
  const subs = await d.subscription.findMany({});
  const live = subs.filter((s) => ["ACTIVE", "IN_GRACE_PERIOD"].includes(s.state));
  const last = await d.event.findFirst({ where: { type: "play_rtdn" }, orderBy: { createdAt: "desc" } });
  const stale = live.length > 0 && (!last || last.createdAt < hours(24 * 7));
  let mismatched = 0;
  for (const s of subs) {
    if (s.expiryAt && s.expiryAt < hours(48) && ["ACTIVE", "IN_GRACE_PERIOD"].includes(s.state)) mismatched++;
  }
  await act(d, { agent: "COIN", action: "billing.reconcile", input: `${subs.length} subscriptions`, reason: "daily" }, async () => ({ result: true, summary: `${live.length} live, ${mismatched} past expiry but still active, last RTDN ${last?.createdAt.toISOString() ?? "never"}` }));
  const warnedKey = "coin-rtdn-warned";
  if (stale && !(await getState<boolean>(d, warnedKey, false))) {
    await act(d, { agent: "COIN", action: "billing.warn", input: "rtdn stale", reason: "no Play notification for 7 days while people are subscribed" }, async () => {
      await warn("Kabinet: Play notifications stopped", [`${live.length} subscriptions are live, but no Play notification has arrived for 7 days (last: ${last?.createdAt.toISOString() ?? "never"}).`, "Check the Pub/Sub push subscription in the Google Cloud project and the play-rtdn function."]);
      return { result: true, summary: "owner warned" };
    });
    await setState(d, warnedKey, true);
  }
  if (!stale) await setState(d, warnedKey, false);
  return { stale, mismatched };
}

// ---------------- PATCH: Azure credits ----------------

/** Warns 60 days before the Azure credits end (AZURE_CREDITS_END, a date in app settings), once a week. */
export async function creditsCheck(d: Db, endsOn: string | undefined, warn: (subject: string, lines: string[]) => Promise<void>): Promise<number | null> {
  if (!endsOn) return null;
  const end = new Date(`${endsOn.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(end.getTime())) return null;
  const left = Math.ceil((end.getTime() - Date.now()) / 86_400_000);
  if (left > 60) return left;
  const week = `credits-warned:${Math.floor(Date.now() / (7 * 86_400_000))}`;
  if (await getState<boolean>(d, week, false)) return left;
  await act(d, { agent: "PATCH", action: "ops.warn", input: `credits end ${end.toISOString().slice(0, 10)}`, reason: `${left} days of Azure credits left` }, async () => {
    await warn("Kabinet: Azure credits end soon", [`The Azure credits end on ${end.toISOString().slice(0, 10)}, in ${left} days.`, "After that the subscription is billed to the card on file. Check the budget in Mission control, Costs."]);
    await notePilot(d, "PATCH", `Azure credits end in ${left} days (${end.toISOString().slice(0, 10)}).`);
    return { result: true, summary: "owner warned" };
  });
  await setState(d, week, true);
  return left;
}
