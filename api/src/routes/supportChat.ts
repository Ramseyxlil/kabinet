// Live support chat in the app (Me > Help and live support, and "Get help" on errors and verdicts).
// ECHO answers each message at once from the help articles, under the same rules as tickets: the
// emergency card first, never medical advice or an amount, privacy to VAULT, abuse to SHIELD. When
// ECHO cannot help, or the person asks for a person, the chat becomes a ticket the team answers in
// the same chat. A chat belongs to the account, or to the phone for a guest.
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { actor, HttpError } from "../auth.js";
import { db } from "../lib/db.js";
import { js, pj } from "../lib/json.js";

type Msg = { by: string; at: string; body: string; tag?: string };
const WANTS_PERSON = /\b(talk|speak|chat) (to|with) (a |an |the )?(person|human|someone|agent|team|staff)\b|\breal person\b|\bhuman\b/i;
const HANDED_OFF = "A person from the team will reply here, usually within one working day. You can close this screen: the reply will be waiting in Me, Help and live support.";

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
    msgs.push({ by: "user", at: now, body: b.text });
    let status = t.status;
    if (status === "open") {
      // Already with a person: the message is added for them; ECHO does not answer over them.
      msgs.push({ by: "ECHO", at: now, body: "Added to your conversation. A person from the team will reply here.", tag: "handoff:queued" });
    } else if (WANTS_PERSON.test(b.text)) {
      msgs.push({ by: "ECHO", at: now, body: HANDED_OFF, tag: "handoff:owner" });
      status = "open";
    } else {
      const { echoAnswer } = await import("../agents/workers.js");
      const { act } = await import("../agents/policy.js");
      const { body, tag } = echoAnswer(b.text);
      await act(d, { agent: "ECHO", action: tag.startsWith("handoff") ? "support.handoff" : "support.reply", input: `chat ${t.id.slice(0, 8)}`, reason: tag }, async () => ({ result: tag, summary: tag }));
      msgs.push({ by: "ECHO", at: now, body, tag });
      if (tag.startsWith("handoff:owner") || tag.startsWith("handoff:SHIELD")) status = "open";
    }
    t = await d.supportTicket.update({ where: { id: t.id }, data: { replies: js(msgs), status } });
    const { EMERGENCY_CARD, isEmergency } = await import("../services/emergency.js");
    return { ...out(t), ...(isEmergency(b.text) ? { emergency: EMERGENCY_CARD } : {}) };
  });

  /** "Talk to a person": the chat becomes a ticket for the team, answered in the same chat. */
  app.post("/api/support/chat/:id/handoff", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { t } = await load(req, id);
    const msgs = pj<Msg[]>(t.replies, []);
    if (t.status !== "open") msgs.push({ by: "ECHO", at: new Date().toISOString(), body: HANDED_OFF, tag: "handoff:owner" });
    const u = await db().supportTicket.update({ where: { id }, data: { replies: js(msgs), status: "open" } });
    return { ...out(u), message: HANDED_OFF };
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
