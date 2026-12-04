// Live support chat in the app (Me > Help and live support, and "Get help" on errors and verdicts).
// ECHO answers each message at once from the person's own data and the whole chat so far (see
// agents/echo.ts): the emergency card first, never medical advice or an amount, privacy to VAULT,
// abuse to SHIELD, safe fixes in the action log, and what it cannot solve logged for the Monday
// report. A chat belongs to the account, or to the phone for a guest.
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { actor, HttpError } from "../auth.js";
import { db } from "../lib/db.js";
import { js, pj } from "../lib/json.js";

type Msg = { by: string; at: string; body: string; tag?: string };
const WANTS_PERSON = /\b(talk|speak|chat) (to|with) (a |an |the )?(person|human|someone|agent|team|staff)\b|\breal person\b|\bhuman\b/i;
// ECHO answers every message itself (owner's decision, 4 Dec 2026); there is no queue for a person.

export async function supportChatRoutes(app: FastifyInstance): Promise<void> {
  const owns = (t: { memberId: string | null; deviceId: string | null }, a: ReturnType<typeof actor>) => (!!t.memberId && t.memberId === a.memberId) || (!t.memberId && !!t.deviceId && t.deviceId === a.deviceId);
  const out = (t: { id: string; status: string; replies: string; errorCode: string | null }) => ({
    chatId: t.id,
    status: t.status,
    handedOff: t.status === "open",
    errorCode: t.errorCode,
    messages: pj<Msg[]>(t.replies, []).map((m) => ({ by: m.by === "user" ? "you" : m.by === "ECHO" ? "ECHO" : "team", at: m.at, body: m.body })),
  });
  async function load(req: FastifyRequest, id: string) {
    const a = actor(req);
    const t = await db().supportTicket.findUnique({ where: { id } });
    if (!t || t.kind !== "chat" || !owns(t, a)) throw new HttpError(404, "chat_not_found", "This chat could not be found. Start a new one in Me, Help and live support.");
    return { t, a };
  }

  /** Sends a message. Without chatId it starts a chat; context is an error code or verdict it came from. */
  app.post("/api/support/chat", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const b = z
      .object({
        chatId: z.string().uuid().optional(),
        text: z.string().trim().min(1).max(2000),
        errorCode: z.string().regex(/^K-[A-Z0-9-]{3,40}$/).optional(),
        context: z.enum(["error", "amber", "red", "me"]).optional(),
      })
      .parse(req.body);
    const a = actor(req);
    if (a.memberId) {
      const { activeRestriction } = await import("../agents/workers.js");
      const held = await activeRestriction(db(), a.memberId, "support");
      if (held) throw new HttpError(429, "restricted", `${held.reason} You can appeal in Me, Account.`);
    }
    const d = db();
    const now = new Date().toISOString();
    let t = b.chatId ? (await load(req, b.chatId)).t : null;
    if (!t) {
      t = await d.supportTicket.create({
        data: { kind: "chat", subject: b.text.slice(0, 200), body: b.context ? `Opened from: ${b.context}` : null, errorCode: b.errorCode ?? null, memberId: a.memberId, deviceId: a.memberId ? null : a.deviceId, status: "answered" },
      });
    }
    const msgs = pj<Msg[]>(t.replies, []);
    const history = msgs.map((m) => ({ by: m.by, body: m.body, at: m.at, tag: m.tag }));
    msgs.push({ by: "user", at: now, body: b.text });
    const { echoRespond, fileForTeam, FIXED } = await import("../agents/echo.js");
    const { act } = await import("../agents/policy.js");
    const who = { ...a, appVersion: String(req.headers["x-app-version"] ?? "") || null };
    // An error code the chat was opened from is part of what the person is asking about.
    const text = b.errorCode && !b.text.includes(b.errorCode) && !history.length ? `${b.text} (the app showed ${b.errorCode})` : b.text;
    const r = await echoRespond(d, { text, history, who, ip: req.ip, chatId: t.id });
    let body = r.body;
    // "I want a person": ECHO says plainly who answers, then helps.
    if (WANTS_PERSON.test(b.text) && !/automated/i.test(body)) body = `${FIXED.human[r.lang]} ${body}`;
    await act(d, { agent: "ECHO", action: r.tag.startsWith("handoff") ? "support.handoff" : "support.reply", input: `chat ${t.id.slice(0, 8)}`, reason: r.tag }, async () => ({ result: r.tag, summary: r.tag }));
    if (r.needsTeam) await fileForTeam(d, r, who, t.id, b.errorCode ?? t.errorCode ?? null).catch((e) => req.log.warn({ err: String(e) }, "echo ticket failed"));
    msgs.push({ by: "ECHO", at: new Date().toISOString(), body, tag: r.tag });
    t = await d.supportTicket.update({ where: { id: t.id }, data: { replies: js(msgs), status: "answered" } });
    const { EMERGENCY_CARD } = await import("../services/emergency.js");
    return { ...out(t), ...(r.emergency ? { emergency: EMERGENCY_CARD } : {}) };
  });

  /** Older apps' "Talk to a person": ECHO says who answers and asks what is wrong. */
  app.post("/api/support/chat/:id/handoff", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { t } = await load(req, id);
    const { FIXED } = await import("../agents/echo.js");
    const msgs = pj<Msg[]>(t.replies, []);
    const message = `${FIXED.human.en} Tell me what isn't working, and I'll look at your account right now.`;
    msgs.push({ by: "ECHO", at: new Date().toISOString(), body: message, tag: "who_answers" });
    const u = await db().supportTicket.update({ where: { id }, data: { replies: js(msgs), status: "answered" } });
    return { ...out(u), message };
  });

  app.get("/api/support/chat/:id", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return out((await load(req, id)).t);
  });

  /** The latest chat of this account or phone, so Help and live support reopens it. */
  app.get("/api/support/chats/latest", async (req) => {
    const a = actor(req);
    const t = await db().supportTicket.findFirst({ where: { kind: "chat", ...(a.memberId ? { memberId: a.memberId } : { deviceId: a.deviceId, memberId: null }) }, orderBy: { updatedAt: "desc" } });
    return { chat: t ? out(t) : null };
  });
}
