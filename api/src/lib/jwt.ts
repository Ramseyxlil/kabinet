import { createHash, generateKeyPairSync, createSign } from "node:crypto";
import { CryptographyClient, KeyClient } from "@azure/keyvault-keys";
import { importJWK, jwtVerify, type JWK } from "jose";
type KeyLike = CryptoKey;
import { azureCredential } from "./azure.js";
import { env, fixedLimits } from "./config.js";

// App JWTs are RS256, signed by the Key Vault key "jwt-signing". The private key never leaves Key Vault.

export type Claims = { sub: string; hh: string; role: string; rv?: boolean; sv?: number };
const ISS = "kabinet";
const AUD = "kabinet-app";

interface Signer {
  kid(): Promise<string>;
  sign(digest: Buffer): Promise<Buffer>;
  publicKey(kid: string): Promise<KeyLike | Uint8Array>;
}

const b64url = (b: Buffer | Uint8Array) => Buffer.from(b).toString("base64url");

class KeyVaultSigner implements Signer {
  private keys = new KeyClient(env.keyVaultUrl, azureCredential());
  private current: { kid: string; at: number } | undefined;
  private pubs = new Map<string, KeyLike | Uint8Array>();

  async kid() {
    if (this.current && Date.now() - this.current.at < 60 * 60 * 1000) return this.current.kid;
    const k = await this.keys.getKey("jwt-signing");
    this.current = { kid: k.id!, at: Date.now() };
    return k.id!;
  }
  async sign(digest: Buffer) {
    const c = new CryptographyClient(await this.kid(), azureCredential());
    const r = await c.sign("RS256", digest);
    return Buffer.from(r.result);
  }
  async publicKey(kid: string) {
    const hit = this.pubs.get(kid);
    if (hit) return hit;
    const version = kid.split("/").pop();
    const k = await this.keys.getKey("jwt-signing", { version });
    const jwk: JWK = { kty: "RSA", n: b64url(k.key!.n!), e: b64url(k.key!.e!) };
    const pub = await importJWK(jwk, "RS256");
    this.pubs.set(kid, pub);
    return pub;
  }
}

/** Local RSA key for tests. */
export class LocalSigner implements Signer {
  private pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
  async kid() {
    return "local-test";
  }
  async sign(_digest: Buffer): Promise<Buffer> {
    // createSign hashes internally, so signJwt calls signInput with the original input instead.
    throw new Error("use signInput");
  }
  signInput(input: string): Buffer {
    return createSign("RSA-SHA256").update(input).sign(this.pair.privateKey);
  }
  async publicKey() {
    return this.pair.publicKey as unknown as KeyLike;
  }
}

let signer: Signer | undefined;
function s(): Signer {
  signer ??= new KeyVaultSigner();
  return signer;
}
export function setSigner(x: Signer): void {
  signer = x;
}

export async function signJwt(claims: Claims, ttlSec = fixedLimits.accessTokenTtlSec): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const kid = await s().kid();
  const header = b64url(Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT", kid })));
  const payload = b64url(Buffer.from(JSON.stringify({ ...claims, iss: ISS, aud: AUD, iat: now, exp: now + ttlSec })));
  const input = `${header}.${payload}`;
  const cur = s();
  const sig = cur instanceof LocalSigner ? cur.signInput(input) : await cur.sign(createHash("sha256").update(input).digest());
  return `${input}.${b64url(sig)}`;
}

export async function verifyJwt(token: string): Promise<Claims> {
  const [h] = token.split(".");
  const header = JSON.parse(Buffer.from(h ?? "", "base64url").toString() || "{}") as { kid?: string };
  if (!header.kid) throw new Error("no kid");
  const key = await s().publicKey(header.kid);
  const { payload } = await jwtVerify(token, key, { issuer: ISS, audience: AUD, algorithms: ["RS256"] });
  return payload as unknown as Claims;
}
