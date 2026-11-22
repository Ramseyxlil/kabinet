// Family Care permissions. See docs/FAMILY_CARE.md. Every check reads the current membership
// rows, so leaving or being removed ends access on the next request.
import type { FastifyRequest } from "fastify";
import { HttpError, member } from "../auth.js";
import type { Db } from "../lib/db.js";
import { pj } from "../lib/json.js";
import { getControls, flagOn } from "../lib/appControls.js";

export const ROLES = ["owner", "caregiver", "member", "dependant"] as const;
export type Role = (typeof ROLES)[number];
export const SHARE_ITEMS = ["cabinet", "doses", "alerts", "diary", "health", "readings", "act"] as const;
export type ShareItem = (typeof SHARE_ITEMS)[number];
export type Share = Partial<Record<ShareItem, boolean>>;

export const MAX_PEOPLE = 6;
export const MAX_FAMILIES_PER_ACCOUNT = 2;

export type FamilyMemberRow = {
  id: string;
  familyId: string;
  role: string;
  memberId: string | null;
  householdId: string;
  personId: string | null;
  displayName: string;
  share: string;
  missedWindowMin: number;
  secondWindowMin: number;
  missedConsentAt: Date | null;
  joinedAt: Date;
  leftAt: Date | null;
};

export const isCarer = (role: string): boolean => role === "owner" || role === "caregiver";

/** The caller's own active row in a family, or 404 (never 403, so families cannot be probed). */
export async function myRow(d: Db, familyId: string, memberId: string): Promise<FamilyMemberRow> {
  const fam = await d.family.findFirst({ where: { id: familyId, deletedAt: null } });
  const row = fam ? await d.familyMember.findFirst({ where: { familyId, memberId, leftAt: null } }) : null;
  if (!row) throw new HttpError(404, "family_not_found");
  return row as FamilyMemberRow;
}

export async function targetRow(d: Db, familyId: string, fmId: string): Promise<FamilyMemberRow> {
  const row = await d.familyMember.findFirst({ where: { id: fmId, familyId, leftAt: null } });
  if (!row) throw new HttpError(404, "person_not_found");
  return row as FamilyMemberRow;
}

export const shareOf = (row: FamilyMemberRow): Share => pj<Share>(row.share, {});

/** Whether `viewer` may see or do `item` for `target` in the same family. */
export function can(viewer: FamilyMemberRow, target: FamilyMemberRow, item: ShareItem): boolean {
  if (viewer.familyId !== target.familyId || viewer.leftAt || target.leftAt) return false;
  if (viewer.id === target.id) return true;
  if (!isCarer(viewer.role)) return false;
  if (target.role === "dependant") return true;
  return shareOf(target)[item] === true;
}

export function requireCan(viewer: FamilyMemberRow, target: FamilyMemberRow, item: ShareItem): void {
  // 404 rather than 403: someone who was not shared with cannot tell what exists.
  if (!can(viewer, target, item)) throw new HttpError(404, "not_shared");
}

/** Feature flag check for a signed-in caller. */
export async function requireFeature(req: FastifyRequest, d: Db, feature: Parameters<typeof flagOn>[0]): Promise<void> {
  const c = await getControls(d);
  const appVersion = String(req.headers["x-app-version"] ?? "") || null;
  if (!flagOn(feature, c.features[feature], { memberId: req.member?.sub ?? null, deviceId: req.deviceId ?? null, appVersion })) {
    throw new HttpError(503, "feature_off", c.features[feature].message.en);
  }
}

// ---------------- Acting for someone ----------------

declare module "fastify" {
  interface FastifyRequest {
    actFor?: { fmId: string; familyId: string; personId: string; ownHousehold: string; byName: string };
  }
}

const ACT_ROUTES: Array<{ method: string; path: RegExp; item: ShareItem }> = [
  { method: "GET", path: /^\/api\/cabinet$/, item: "cabinet" },
  { method: "GET", path: /^\/api\/packs\/[^/]+$/, item: "cabinet" },
  { method: "GET", path: /^\/api\/doses$/, item: "doses" },
  { method: "POST", path: /^\/api\/packs$/, item: "act" },
  { method: "PATCH", path: /^\/api\/packs\/[^/]+$/, item: "act" },
  { method: "POST", path: /^\/api\/packs\/[^/]+\/doses$/, item: "act" },
];

/**
 * preHandler for the pack routes: with `X-Act-For`, checks the permission and switches the call
 * to the target's household and person. Pack ids in the path must belong to that person.
 */
export async function actForHook(req: FastifyRequest, d: Db): Promise<void> {
  const raw = req.headers["x-act-for"];
  if (raw === undefined) return;
  const fmId = String(raw);
  if (!/^[0-9a-f-]{36}$/i.test(fmId)) throw new HttpError(400, "invalid_request");
  const c = member(req);
  const url = req.url.split("?")[0]!;
  const route = ACT_ROUTES.find((r) => r.method === req.method && r.path.test(url));
  if (!route) throw new HttpError(403, "not_allowed_for_others");
  const target = (await d.familyMember.findFirst({ where: { id: fmId, leftAt: null } })) as FamilyMemberRow | null;
  if (!target || !target.personId) throw new HttpError(404, "person_not_found");
  const fam = await d.family.findFirst({ where: { id: target.familyId, deletedAt: null } });
  const viewer = fam ? await d.familyMember.findFirst({ where: { familyId: target.familyId, memberId: c.sub, leftAt: null } }) : null;
  if (!viewer) throw new HttpError(404, "person_not_found");
  requireCan(viewer as FamilyMemberRow, target, route.item);
  // Reading the doses list also needs the cabinet; writing also needs the item it writes.
  if (route.item === "act" && req.method === "POST" && /doses$/.test(url)) requireCan(viewer as FamilyMemberRow, target, "doses");
  await requireFeature(req, d, "family_care");
  const packId = (req.params as { id?: string } | undefined)?.id;
  if (packId) {
    const p = await d.pack.findFirst({ where: { id: packId, householdId: target.householdId, personId: target.personId, deletedAt: null }, select: { id: true } });
    if (!p) throw new HttpError(404, "pack_not_found");
  }
  req.actFor = { fmId, familyId: target.familyId, personId: target.personId, ownHousehold: c.hh, byName: (viewer as FamilyMemberRow).displayName };
  req.member = { ...c, hh: target.householdId };
}

/** Families the caller is in, with their own row. */
export async function myFamilies(d: Db, memberId: string): Promise<FamilyMemberRow[]> {
  const rows = (await d.familyMember.findMany({ where: { memberId, leftAt: null } })) as FamilyMemberRow[];
  const fams = await d.family.findMany({ where: { id: { in: rows.map((r) => r.familyId) }, deletedAt: null } });
  return rows.filter((r) => fams.some((f) => f.id === r.familyId));
}

/** Everyone who should hear about something that happened to `personId` in `householdId`. */
export async function carersFor(d: Db, householdId: string, personId: string | null, item: ShareItem): Promise<FamilyMemberRow[]> {
  if (!personId) return [];
  const targets = (await d.familyMember.findMany({ where: { householdId, personId, leftAt: null } })) as FamilyMemberRow[];
  const out: FamilyMemberRow[] = [];
  for (const t of targets) {
    const fam = await d.family.findFirst({ where: { id: t.familyId, deletedAt: null } });
    if (!fam) continue;
    const rows = (await d.familyMember.findMany({ where: { familyId: t.familyId, leftAt: null } })) as FamilyMemberRow[];
    for (const r of rows) if (r.id !== t.id && r.memberId && can(r, t, item) && !out.some((o) => o.memberId === r.memberId)) out.push(r);
  }
  return out;
}
