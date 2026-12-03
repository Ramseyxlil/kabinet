import type { FastifyInstance } from "fastify";
import { markTestDevice } from "../lib/testTraffic.js";
import { z } from "zod";
import { getSecret } from "../lib/azure.js";
import { fixedLimits } from "../lib/config.js";
import { encryptField, hmac, randomDigits, randomToken, safeEqual } from "../lib/crypto.js";
import { db } from "../lib/db.js";
import { signJwt } from "../lib/jwt.js";
import { normalizeIdentity, otpProvider, type Channel } from "../lib/otp.js";
import { HttpError, member, requireMember } from "../auth.js";
import { hasConsent } from "../services/persons.js";
import { getControls } from "../lib/appControls.js";
import { verifyGoogleIdToken } from "../lib/google.js";

const Start = z.object({
  channel: z.enum(["email", "sms"]),
  identity: z.string().min(3).max(200),
  lang: z.enum(["en", "pcm", "yo", "ha", "ig"]).default("en"),
  purpose: z.enum(["signin", "delete"]).default("signin"),
});
export const AppLang = z.enum(["en", "pcm", "yo", "ha", "ig"]);
const Verify = z.object({ channel: z.enum(["email", "sms"]), identity: z.string().min(3).max(200), code: z.string().regex(/^\d{6}$/), lang: AppLang.default("en") });
const GoogleSignIn = z.object({ idToken: z.string().min(20).max(4096), lang: AppLang.default("en") });

export const identityHash = (channel: Channel, identity: string) => hmac("otp-pepper", `${channel}:${identity}`);
const codeHash = (challengeId: string, code: string) => hmac("otp-pepper", `code:${challengeId}:${code}`);
const ipHash = (ip: string) => hmac("otp-pepper", `ip:${ip}`);

export async function isReviewer(channel: Channel, identity: string): Promise<boolean> {
  const r = channel === "email" ? (await getSecret("reviewer-email")).toLowerCase() : await getSecret("reviewer-phone");
  return !!r && r === identity;
}

/** Creates a challenge and sends the code. Shared by the app sign-in and the web delete-account flow. */
export async function startOtp(input: z.infer<typeof Start>, ip: string): Promise<void> {
  const identity = normalizeIdentity(input.channel, input.identity);
  if (!identity) throw new HttpError(400, "invalid_identity");
  const d = db();
  const idHash = await identityHash(input.channel, identity);
  const ipH = await ipHash(ip);
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const reviewer = await isReviewer(input.channel, identity);
  if (!reviewer) {
    const [byId, byIp] = await Promise.all([
      d.otpChallenge.count({ where: { identityHash: idHash, createdAt: { gt: hourAgo } } }),
      d.otpChallenge.count({ where: { ipHash: ipH, createdAt: { gt: hourAgo } } }),
    ]);
    if (byId >= fixedLimits.otpPerIdentityPerHour || byIp >= fixedLimits.otpPerIpPerHour) throw new HttpError(429, "too_many_codes", "Too many codes. Try again in an hour.");
  }
  const code = reviewer ? await getSecret("reviewer-otp-code") : randomDigits(6);
  const ch = await d.otpChallenge.create({
    data: { channel: input.channel, identityHash: idHash, codeHash: "pending", purpose: input.purpose, expiresAt: new Date(Date.now() + fixedLimits.otpTtlMs), ipHash: ipH },
  });
  await d.otpChallenge.update({ where: { id: ch.id }, data: { codeHash: await codeHash(ch.id, code) } });
  if (reviewer) {
    await d.auditLog.create({ data: { actor: "reviewer", action: "reviewer_otp_start", target: input.channel } });
    return;
  }
  // Code emails exist in English and Pidgin; Yoruba, Hausa and Igbo get English until reviewed.
  await otpProvider(input.channel).send(identity, code, input.lang === "pcm" ? "pcm" : "en");
}

/** Checks a code. Returns the identity hash on success. Each challenge allows 5 tries. */
export async function checkOtp(channel: Channel, rawIdentity: string, code: string, purpose: "signin" | "delete"): Promise<{ identity: string; idHash: string }> {
  const identity = normalizeIdentity(channel, rawIdentity);
  if (!identity) throw new HttpError(400, "invalid_identity");
  const d = db();
  const idHash = await identityHash(channel, identity);
  // The review and test account signs in with its fixed code from Key Vault. Many emulator jobs
  // sign in at once, so it must not depend on one pending challenge that another job consumes.
  if (purpose === "signin" && (await isReviewer(channel, identity))) {
    const fixed = await getSecret("reviewer-otp-code").catch(() => "");
    if (fixed && safeEqual(code, fixed)) {
      await d.auditLog.create({ data: { actor: "reviewer", action: "reviewer_login", target: channel } });
      return { identity, idHash };
    }
  }
  const ch = await d.otpChallenge.findFirst({ where: { identityHash: idHash, purpose, consumedAt: null }, orderBy: { createdAt: "desc" } });
  if (!ch || ch.expiresAt.getTime() < Date.now()) throw new HttpError(400, "code_expired", "That code has expired. Ask for a new one.");
  if (ch.attempts >= fixedLimits.otpMaxAttempts) throw new HttpError(429, "too_many_tries", "Too many tries. Ask for a new code.");
  await d.otpChallenge.update({ where: { id: ch.id }, data: { attempts: { increment: 1 } } });
  if (!safeEqual(await codeHash(ch.id, code), ch.codeHash)) throw new HttpError(400, "wrong_code", "That code is not right.");
  await d.otpChallenge.update({ where: { id: ch.id }, data: { consumedAt: new Date() } });
  if (await isReviewer(channel, identity)) await d.auditLog.create({ data: { actor: "reviewer", action: "reviewer_login", target: channel } });
  return { identity, idHash };
}

async function issueTokens(m: { id: string; householdId: string; role: string; isReviewer: boolean; sessionVersion?: number; suspendedAt?: Date | null }) {
  if (m.suspendedAt) throw new HttpError(403, "account_suspended", "Your account is paused. Contact abdulrafiu@izusoft.tech.");
  const refreshToken = randomToken(32);
  await db().refreshToken.create({
    data: { memberId: m.id, tokenHash: await hmac("refresh-pepper", refreshToken), expiresAt: new Date(Date.now() + fixedLimits.refreshTokenTtlDays * 86400_000) },
  });
  const accessToken = await signJwt({ sub: m.id, hh: m.householdId, role: m.role, rv: m.isReviewer || undefined, sv: m.sessionVersion ?? 0 });
  return { accessToken, refreshToken, expiresInSec: fixedLimits.accessTokenTtlSec };
}

export async function authRoutes(app: FastifyInstance) {
  app.post("/api/auth/otp/start", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const body = Start.parse(req.body);
    await startOtp(body, req.ip);
    return { ok: true, channel: body.channel, expiresInSec: fixedLimits.otpTtlMs / 1000 };
  });

  app.post("/api/auth/otp/verify", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const body = Verify.parse(req.body);
    const { identity, idHash } = await checkOtp(body.channel, body.identity, body.code, "signin");
    return signInIdentity(body.channel, identity, idHash, body.lang, req.deviceId);
  });

  /** "Continue with Google": a verified Google email signs in to the same account as email codes. */
  app.post("/api/auth/google", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const body = GoogleSignIn.parse(req.body);
    const { email } = await verifyGoogleIdToken(body.idToken);
    const identity = normalizeIdentity("email", email);
    if (!identity) throw new HttpError(401, "google_email_unverified", "Your Google account has no usable email. Use your email instead.");
    // The email comes back so the app can say "You're signed in as <email>" and show it in Me.
    return { ...(await signInIdentity("email", identity, await identityHash("email", identity), body.lang, req.deviceId)), email: identity };
  });

  app.post("/api/auth/refresh", async (req) => {
    const { refreshToken } = z.object({ refreshToken: z.string().min(20).max(200) }).parse(req.body);
    const d = db();
    const row = await d.refreshToken.findUnique({ where: { tokenHash: await hmac("refresh-pepper", refreshToken) } });
    if (!row || row.revokedAt || row.expiresAt.getTime() < Date.now()) throw new HttpError(401, "refresh_invalid");
    const m = await d.member.findUnique({ where: { id: row.memberId } });
    if (!m || m.deletedAt) throw new HttpError(401, "refresh_invalid");
    await d.refreshToken.update({ where: { id: row.id }, data: { revokedAt: new Date() } });
    await d.member.update({ where: { id: m.id }, data: { lastSeenAt: new Date() } });
    return issueTokens(m);
  });

  app.post("/api/auth/logout", async (req) => {
    const { refreshToken } = z.object({ refreshToken: z.string().min(20).max(200) }).parse(req.body);
    const d = db();
    const row = await d.refreshToken.findUnique({ where: { tokenHash: await hmac("refresh-pepper", refreshToken) } });
    if (row && !row.revokedAt) await d.refreshToken.update({ where: { id: row.id }, data: { revokedAt: new Date() } });
    return { ok: true };
  });

  app.get("/api/me", { preHandler: requireMember }, async (req) => {
    const c = member(req);
    const d = db();
    const m = await d.member.findUnique({ where: { id: c.sub } });
    if (!m || m.deletedAt) throw new HttpError(401, "sign_in_required");
    return { id: m.id, householdId: m.householdId, role: m.role, lang: m.lang, channel: m.channel, hasConsent: await hasConsent(d, m.householdId) };
  });

  app.patch("/api/me", { preHandler: requireMember }, async (req) => {
    const { lang } = z.object({ lang: z.enum(["en", "pcm"]) }).parse(req.body);
    await db().member.update({ where: { id: member(req).sub }, data: { lang } });
    return { ok: true };
  });
}

/** Finds or creates the member for a verified identity and issues tokens. */
async function signInIdentity(channel: Channel, identity: string, idHash: string, lang: string, deviceId?: string | null) {
  const d = db();
  let m = await d.member.findUnique({ where: { identityHash: idHash } });
  if (m?.deletedAt) {
    // A deleted account that signs in again starts fresh.
    await d.member.update({ where: { id: m.id }, data: { identityHash: `deleted:${m.id}` } });
    m = null;
  }
  if (!m) {
    const controls = await getControls(d);
    if (!controls.features.signups.on) throw new HttpError(503, "feature_off", controls.features.signups.message.en);
    const hh = await d.household.create({ data: {} });
    m = await d.member.create({
      data: { householdId: hh.id, identityHash: idHash, identityEnc: await encryptField(identity), channel, role: "owner", lang, isReviewer: await isReviewer(channel, identity) },
    });
  } else {
    await d.member.update({ where: { id: m.id }, data: { lastSeenAt: new Date() } });
  }
  // A review account marks the phone it signs in on as a test device (its earlier guest checks too).
  if (m.isReviewer) await markTestDevice(d, deviceId).catch(() => undefined);
  const tokens = await issueTokens(m);
  return { ...tokens, member: { id: m.id, householdId: m.householdId, role: m.role, lang: m.lang, channel: m.channel }, hasConsent: await hasConsent(d, m.householdId) };
}
