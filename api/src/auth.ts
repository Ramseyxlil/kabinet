import type { FastifyReply, FastifyRequest } from "fastify";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { getSecret } from "./lib/azure.js";
import { env } from "./lib/config.js";
import { verifyJwt, type Claims } from "./lib/jwt.js";
import { roleAllows, type AdminRole } from "./lib/adminRoles.js";

declare module "fastify" {
  interface FastifyRequest {
    member?: Claims;
    deviceId?: string;
    admin?: { oid: string; email: string | null; name: string | null };
    adminRole?: AdminRole;
  }
}

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message?: string,
  ) {
    super(message ?? code);
  }
}

function bearer(req: FastifyRequest): string | null {
  const h = req.headers.authorization;
  return h && h.startsWith("Bearer ") ? h.slice(7) : null;
}

/** Reads the app JWT if present, and the device id header. Never fails. */
export async function readIdentity(req: FastifyRequest): Promise<void> {
  const d = req.headers["x-device-id"];
  if (typeof d === "string" && /^[A-Za-z0-9-]{8,80}$/.test(d)) req.deviceId = d;
  const t = bearer(req);
  if (!t) return;
  try {
    req.member = await verifyJwt(t);
  } catch {
    /* treated as anonymous; requireMember will reject */
  }
}

const statusCache = new Map<string, { at: number; suspended: boolean; sv: number; deleted: boolean }>();
export function clearMemberStatusCache(): void {
  statusCache.clear();
}

/** Suspended members are paused; a raised session version signs every device out. */
export async function memberStatus(memberId: string) {
  const hit = statusCache.get(memberId);
  if (hit && Date.now() - hit.at < 60_000) return hit;
  const { db } = await import("./lib/db.js");
  const m = await db().member.findUnique({ where: { id: memberId }, select: { suspendedAt: true, sessionVersion: true, deletedAt: true } });
  const v = { at: Date.now(), suspended: !!m?.suspendedAt, sv: m?.sessionVersion ?? 0, deleted: !m || !!m.deletedAt };
  statusCache.set(memberId, v);
  return v;
}

export async function requireMember(req: FastifyRequest): Promise<void> {
  if (!req.member) throw new HttpError(401, "sign_in_required");
  const st = await memberStatus(req.member.sub);
  if (st.suspended) throw new HttpError(403, "account_suspended", "Your account is paused. Contact abdulrafiu@izusoft.tech.");
  if (st.deleted || (req.member.sv ?? 0) !== st.sv) throw new HttpError(401, "sign_in_required");
}

export function member(req: FastifyRequest): Claims {
  if (!req.member) throw new HttpError(401, "sign_in_required");
  return req.member;
}

/** Either a signed-in household or an anonymous device id is needed for a check. */
export function actor(req: FastifyRequest): { householdId: string | null; memberId: string | null; deviceId: string | null } {
  if (!req.member && !req.deviceId) throw new HttpError(400, "device_id_required");
  return { householdId: req.member?.hh ?? null, memberId: req.member?.sub ?? null, deviceId: req.deviceId ?? null };
}

// Admin: Microsoft Entra ID access token for the "Kabinet Admin" app.
let jwks: ReturnType<typeof createRemoteJWKSet> | undefined;
type AdminVerifier = (token: string) => Promise<{ oid: string; email: string | null; name: string | null }>;
let adminVerifier: AdminVerifier | undefined;
export function setAdminVerifier(v: AdminVerifier): void {
  adminVerifier = v;
}

/**
 * Email for the admin allow list. External accounts can arrive as "live.com#a@b.com" or as a
 * guest UPN like "a_b.com#EXT#@tenant.onmicrosoft.com"; both map back to "a@b.com".
 */
export function adminEmailFromClaims(p: Record<string, unknown>): string | null {
  const raw = (p.email ?? p.preferred_username ?? p.upn ?? p.unique_name ?? null) as string | null;
  if (!raw) return null;
  let e = raw.toLowerCase().replace(/^live\.com#/, "");
  const ext = e.match(/^(.+)#ext#@/);
  if (ext) {
    const local = ext[1]!;
    const i = local.lastIndexOf("_");
    e = i > 0 ? `${local.slice(0, i)}@${local.slice(i + 1)}` : local;
  }
  return e;
}

async function verifyEntra(token: string) {
  jwks ??= createRemoteJWKSet(new URL(`https://login.microsoftonline.com/${env.entraTenantId}/discovery/v2.0/keys`));
  const { payload } = await jwtVerify(token, jwks, {
    issuer: `https://login.microsoftonline.com/${env.entraTenantId}/v2.0`,
    audience: [env.entraAdminClientId, `api://${env.entraAdminClientId}`],
  });
  const scopes = String(payload.scp ?? "").split(" ");
  if (!scopes.includes("admin.access")) throw new HttpError(403, "missing_scope");
  return { oid: String(payload.oid), email: adminEmailFromClaims(payload), name: (payload.name as string) ?? null };
}

export async function requireAdmin(req: FastifyRequest, _reply: FastifyReply): Promise<void> {
  const t = bearer(req);
  if (!t) throw new HttpError(401, "admin_sign_in_required");
  let who: { oid: string; email: string | null; name: string | null };
  try {
    who = await (adminVerifier ?? verifyEntra)(t);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(401, "admin_token_invalid");
  }
  const oids = (await getSecret("admin-oids")).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const emails = (await getSecret("admin-emails")).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  let role: AdminRole | null = oids.includes(who.oid.toLowerCase()) || (who.email && emails.includes(who.email)) ? "owner" : null;
  if (!role && who.email) {
    const { db } = await import("./lib/db.js");
    const r = await db().adminRole.findUnique({ where: { email: who.email } }).catch(() => null);
    if (r?.role === "pharmacist" || r?.role === "support") role = r.role;
  }
  if (!role) throw new HttpError(403, "not_an_admin");
  req.admin = who;
  req.adminRole = role;
  // Least privilege on every admin path, old and new.
  if (!roleAllows(role, req.method, req.url)) throw new HttpError(403, "not_allowed_for_role", `The ${role} role cannot use this.`);
}
