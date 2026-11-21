import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { getSecret } from "./azure.js";

// Field-level encryption for health data. AES-256-GCM with a 32-byte key held in Key Vault.
// Format: v1.<iv b64>.<tag b64>.<ciphertext b64>

async function fieldKey(): Promise<Buffer> {
  const k = Buffer.from(await getSecret("field-encryption-key", 60 * 60 * 1000), "base64");
  if (k.length !== 32) throw new Error("field-encryption-key must be 32 bytes");
  return k;
}

export async function encryptField(plain: string): Promise<string> {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", await fieldKey(), iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v1.${iv.toString("base64")}.${c.getAuthTag().toString("base64")}.${ct.toString("base64")}`;
}

export async function decryptField(enc: string): Promise<string> {
  const [v, ivB, tagB, ctB] = enc.split(".");
  if (v !== "v1" || !ivB || !tagB || ctB === undefined) throw new Error("bad ciphertext");
  const d = createDecipheriv("aes-256-gcm", await fieldKey(), Buffer.from(ivB, "base64"));
  d.setAuthTag(Buffer.from(tagB, "base64"));
  return Buffer.concat([d.update(Buffer.from(ctB, "base64")), d.final()]).toString("utf8");
}

export async function encryptJson(value: unknown): Promise<string> {
  return encryptField(JSON.stringify(value));
}

export async function decryptJson<T>(enc: string): Promise<T> {
  return JSON.parse(await decryptField(enc)) as T;
}

/** Keyed hash for lookups (identities, OTP codes, IPs). */
export async function hmac(secretName: string, value: string): Promise<string> {
  const key = await getSecret(secretName, 60 * 60 * 1000);
  return createHmac("sha256", key).update(value).digest("base64url");
}

export function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function randomDigits(n: number): string {
  let s = "";
  for (let i = 0; i < n; i++) s += String(randomInt(0, 10));
  return s;
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}
