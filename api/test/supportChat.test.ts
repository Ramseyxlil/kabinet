// Live support chat: a question gets ECHO's answer at once, medical questions go to the pharmacist,
// emergencies show the card, and "talk to a person" hands the chat to the team as a ticket.
import { beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { setSecretOverride } from "../src/lib/azure.js";
import { setDb } from "../src/lib/db.js";
import { LocalSigner, setSigner } from "../src/lib/jwt.js";
import { fakeDb } from "./fakeDb.js";

let d: ReturnType<typeof fakeDb>;
let app: FastifyInstance;
const phone = (id: string) => ({ "x-device-id": id });

beforeAll(async () => {
  setSecretOverride("jwt-secret", "x".repeat(48));
  setSigner(new LocalSigner());
  d = fakeDb();
  setDb(d as never);
  app = await buildApp();
});

const say = async (text: string, device = "chat-phone-1", chatId?: string, extra: Record<string, unknown> = {}) => {
  const r = await app.inject({ method: "POST", url: "/api/support/chat", headers: phone(device), payload: { text, ...(chatId ? { chatId } : {}), ...extra } });
  expect(r.statusCode, r.body).toBe(200);
  return r.json();
};

describe("live support chat with ECHO", () => {
  it("a full chat: ECHO answers every message itself, a request for a person included", async () => {
    const a = await say("What do green, amber and red mean on a verdict?", "chat-phone-1", undefined, { context: "me" });
    expect(a.messages.map((m: { by: string }) => m.by)).toEqual(["you", "ECHO"]);
    expect(a.messages[1].body).toMatch(/green/i);
    expect(a.messages[1].body).not.toMatch(/Here is where|Thank you for writing/);
    expect(a.handedOff).toBe(false);

    const b = await say("That did not help, I want to talk to a person", "chat-phone-1", a.chatId);
    expect(b.handedOff).toBe(false);
    expect(b.messages.at(-1).by).toBe("ECHO");
    expect(b.messages.at(-1).body).toMatch(/automated support assistant/);
    expect(b.messages.at(-1).body).not.toMatch(/A person from the team/);
    const ticket = await d.supportTicket.findUnique({ where: { id: a.chatId } });
    expect(ticket!.kind).toBe("chat");
    expect(ticket!.status).toBe("answered");

    // Every later message gets an answer too.
    const c = await say("Thanks", "chat-phone-1", a.chatId);
    expect(c.messages.at(-1).by).toBe("ECHO");

    // The team's reply shows in the same chat, and the chat reopens from Help and live support.
    const msgs = JSON.parse(String(ticket!.replies));
    await d.supportTicket.update({ where: { id: a.chatId }, data: { replies: JSON.stringify([...JSON.parse(String((await d.supportTicket.findUnique({ where: { id: a.chatId } }))!.replies)), { by: "owner", at: new Date().toISOString(), body: "Hello, I can help." }]) } });
    expect(msgs.length).toBeGreaterThan(0);
    const latest = (await app.inject({ method: "GET", url: "/api/support/chats/latest", headers: phone("chat-phone-1") })).json();
    expect(latest.chat.chatId).toBe(a.chatId);
    expect(latest.chat.messages.at(-1)).toMatchObject({ by: "team", body: "Hello, I can help." });
  });

  it("older apps' Talk to a person button gets ECHO's answer, not a queue", async () => {
    const a = await say("How do I snap a medicine from my gallery?", "chat-phone-2");
    const r = (await app.inject({ method: "POST", url: `/api/support/chat/${a.chatId}/handoff`, headers: phone("chat-phone-2") })).json();
    expect(r.handedOff).toBe(false);
    expect(r.message).toMatch(/support assistant/);
  });

  it("never gives medical advice, and shows the emergency card for emergency words", async () => {
    const m = await say("How many tablets should I take for my fever?", "chat-phone-3");
    expect(m.messages.at(-1).body).toMatch(/can't give advice about medicines.*pharmacist/);
    expect(m.messages.at(-1).body).not.toMatch(/\d+\s?(mg|ml|tablets?)/);
    const e = await say("My child swallowed the whole bottle and is not breathing", "chat-phone-3");
    expect(e.emergency).toBeTruthy();
    expect(e.messages.at(-1).body).toMatch(/call 112/);
  });

  it("an error code and where the chat was opened from are kept for the team", async () => {
    const a = await say("Continue with Google shows nothing", "chat-phone-4", undefined, { errorCode: "K-SIGNIN-GOOGLE-CONFIG", context: "error" });
    const t = await d.supportTicket.findUnique({ where: { id: a.chatId } });
    expect(t!.errorCode).toBe("K-SIGNIN-GOOGLE-CONFIG");
    expect(t!.body).toBe("Opened from: error");
  });

  it("a chat belongs to its phone: another phone cannot read or add to it", async () => {
    const a = await say("How do reminders work?", "chat-phone-5");
    expect((await app.inject({ method: "GET", url: `/api/support/chat/${a.chatId}`, headers: phone("someone-else") })).statusCode).toBe(404);
    const r = await app.inject({ method: "POST", url: "/api/support/chat", headers: phone("someone-else"), payload: { text: "hi", chatId: a.chatId } });
    expect(r.statusCode).toBe(404);
    expect(r.json().message).toMatch(/Start a new one in Me, Help and live support/);
  });
});
