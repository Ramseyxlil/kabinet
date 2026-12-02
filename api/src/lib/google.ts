// "Continue with Google": the app gets a Google ID token from Android Credential Manager and the
// API checks it here. Google learns only that the person signed in to Kabinet. The verified email
// becomes the account identity, the same one email-code sign-in uses, so both reach one account.
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { HttpError } from "../auth.js";

const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
let keys: JWTVerifyGetKey | null = null;

/** Tests replace Google's key set. */
export function setGoogleKeys(k: JWTVerifyGetKey | null) {
  keys = k;
}

/** The OAuth client ids whose tokens are accepted (the web client id the Android app asks for). */
export function googleClientIds(): string[] {
  return (process.env.GOOGLE_OAUTH_CLIENT_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function verifyGoogleIdToken(idToken: string): Promise<{ email: string; sub: string }> {
  const audience = googleClientIds();
  if (!audience.length) throw new HttpError(503, "google_signin_off", "Google sign-in is not set up. Use your email instead.");
  keys ??= createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
  let payload: Record<string, unknown>;
  try {
    ({ payload } = await jwtVerify(idToken, keys, { issuer: ISSUERS, audience, clockTolerance: 60 }));
  } catch {
    throw new HttpError(401, "google_token_invalid", "We could not confirm your Google sign-in. Try again, or use your email.");
  }
  const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  if (!email || payload.email_verified !== true) throw new HttpError(401, "google_email_unverified", "Your Google account has no verified email. Use your email instead.");
  return { email, sub: String(payload.sub ?? "") };
}
