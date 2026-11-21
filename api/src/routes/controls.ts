import type { FastifyReply, FastifyRequest } from "fastify";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { env } from "../lib/config.js";
import { HttpError } from "../auth.js";

export const REAUTH_MAX_AGE_SEC = 30 * 60;

let jwks: ReturnType<typeof createRemoteJWKSet> | undefined;
type IdTokenCheck = (idToken: string) => Promise<{ oid: string; authTime: number }>;
let checker: IdTokenCheck | undefined;
export function setIdTokenCheck(c: IdTokenCheck): void {
  checker = c;
}

async function verifyIdToken(idToken: string) {
  jwks ??= createRemoteJWKSet(new URL(`https://login.microsoftonline.com/${env.entraTenantId}/discovery/v2.0/keys`));
  const { payload } = await jwtVerify(idToken, jwks, { issuer: `https://login.microsoftonline.com/${env.entraTenantId}/v2.0`, audience: env.entraAdminClientId });
  return { oid: String(payload.oid), authTime: Number(payload.auth_time ?? payload.iat ?? 0) };
}

/**
 * Sensitive admin actions need a sign-in from the last 30 minutes. The admin pages send the Entra
 * ID token (header x-id-token); its auth_time must be recent and its user must match the access token.
 * Otherwise the API answers 401 reauth_required and the page asks Microsoft to sign in again.
 */
export async function requireRecentSignIn(req: FastifyRequest, _reply: FastifyReply): Promise<void> {
  const idToken = req.headers["x-id-token"];
  if (typeof idToken !== "string" || !idToken) throw new HttpError(401, "reauth_required", "Please sign in again to do this.");
  let r: { oid: string; authTime: number };
  try {
    r = await (checker ?? verifyIdToken)(idToken);
  } catch {
    throw new HttpError(401, "reauth_required", "Please sign in again to do this.");
  }
  if (!req.admin || r.oid.toLowerCase() !== req.admin.oid.toLowerCase()) throw new HttpError(401, "reauth_required", "Please sign in again to do this.");
  if (Date.now() / 1000 - r.authTime > REAUTH_MAX_AGE_SEC) throw new HttpError(401, "reauth_required", "Your last sign-in is more than 30 minutes old. Please sign in again.");
}
