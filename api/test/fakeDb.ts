// A small in-memory stand-in for the Prisma client. It supports only the query shapes the
// API uses (equality, in, notIn, not, contains, startsWith, gt/gte/lt/lte, OR, NOT, orderBy, take).
import { randomUUID } from "node:crypto";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
type Where = Record<string, unknown>;

const DEFAULTS: Record<string, Row> = {
  snap: { photoPaths: "[]", timings: "{}", promptTokens: 0, completionTokens: 0, modelCalls: 0, cacheHit: false, source: "photo", status: "extracted", householdId: null, deviceId: null, personId: null, productId: null, nrn: null, verdict: null, confirmed: null, extracted: null, reasons: null },
  pack: { status: "active", photoPaths: "[]", verdictReasons: "[]", checkinEnabled: false, expiryReminder: true, deletedAt: null, personId: null, packSize: null, unitsPerDose: null, trackByDate: false, courseDays: null, courseStartedAt: null, clashes: "[]", addedByMemberId: null, productId: null },
  family: { deletedAt: null },
  familyMember: { share: "{}", missedWindowMin: 0, secondWindowMin: 0, missedConsentAt: null, leftAt: null, personId: null, memberId: null },
  familyInvite: { usedAt: null, usedBy: null },
  entitlement: { familyId: null, memberId: null, endAt: null, payerMemberId: null, subscriptionId: null, revokedAt: null, note: null },
  subscription: { basePlanId: null, expiryAt: null, autoRenewing: false, linkedTokenHash: null, regionCode: null, lastEventAt: null },
  sponsorBatch: { revokedAt: null },
  sponsorCode: { redeemedFamilyId: null, redeemedAt: null },
  diaryEntry: { packId: null, redFlags: "[]", byMemberId: null, deletedAt: null },
  reading: { flag: null, byMemberId: null, deletedAt: null },
  clinicShare: { revokedAt: null, viewCount: 0 },
  fastingPlan: { prior: "{}", appliedAt: null, revertedAt: null },
  ruleSignoff: { signedBy: null, signedAt: null, note: null },
  supportTicket: { status: "open", replies: "[]", errorCode: null, memberId: null, body: null },
  alert: { status: "pending_review", products: "[]", nrns: "[]", batches: "[]", manufacturers: "[]", triageDecision: null, extracted: null, isMedicine: true, concernsNigeria: true, alertType: "other", source: "nafdac", productCategory: "medicine" },
  person: { deletedAt: null, importKey: null },
  labResult: { deletedAt: null, familyShared: false },
  immunisation: { deletedAt: null, placeEnc: null },
  translationString: { status: "draft", text: null, safety: false, reviewedBy: null, reviewedAt: null },
  member: { deletedAt: null, role: "owner", lang: "en", isReviewer: false, notifyPrefs: '{"push":true,"sms":true,"email":true}', phoneEnc: null, suspendedAt: null, sessionVersion: 0 },
  household: { deletedAt: null },
  consent: { withdrawnAt: null },
  otpChallenge: { attempts: 0, consumedAt: null, purpose: "signin" },
  refreshToken: { revokedAt: null },
  event: { props: "{}" },
  approval: { status: "pending", instanceId: null, remindedAt: null, emailSentAt: null, decidedAt: null, decidedBy: null },
  notification: { readAt: null, deepLink: null },
  exportRequest: { status: "pending" },
  agentRun: { outcome: "running" },
  agentAction: { result: null, reversible: false, undo: null, undoOf: null, secondCheck: null, onBehalfOf: null, conversationId: null },
  pilotTurn: { tools: "[]" },
  pilotProposal: { status: "pending", typedConfirm: null, decidedAt: null },
  restriction: { appealText: null, appealStatus: null, appealDecidedBy: null, liftedAt: null },
};
const INT_IDS = new Set(["product", "leafletText", "explainCache", "event", "auditLog", "agentAction"]);
const KEY_IDS: Record<string, string> = { systemState: "key", usageDay: "day", adminRole: "email" };

function cmp(v: unknown, cond: unknown): boolean {
  if (cond === null) return v === null || v === undefined;
  if (cond instanceof Date) return v instanceof Date && v.getTime() === cond.getTime();
  if (typeof cond !== "object") return v === cond;
  const c = cond as Record<string, unknown>;
  for (const [op, x] of Object.entries(c)) {
    const val = v instanceof Date ? v.getTime() : v;
    const xv = x instanceof Date ? x.getTime() : x;
    if (op === "in" && !(x as unknown[]).includes(v)) return false;
    if (op === "notIn" && (x as unknown[]).includes(v)) return false;
    if (op === "not" && (x === null ? v === null || v === undefined : cmp(v, x))) return false;
    if (op === "contains" && !(typeof v === "string" && v.toLowerCase().includes(String(x).toLowerCase()))) return false;
    if (op === "startsWith" && !(typeof v === "string" && v.startsWith(String(x)))) return false;
    if (op === "gt" && !((val as number) > (xv as number))) return false;
    if (op === "gte" && !((val as number) >= (xv as number))) return false;
    if (op === "lt" && !((val as number) < (xv as number))) return false;
    if (op === "lte" && !((val as number) <= (xv as number))) return false;
  }
  return true;
}

let currentTables: Map<string, Row[]> | undefined;

function matches(row: Row, where: Where | undefined): boolean {
  if (!where) return true;
  for (const [k, cond] of Object.entries(where)) {
    if (k === "OR") {
      if (!(cond as Where[]).some((w) => matches(row, w))) return false;
      continue;
    }
    if (k === "NOT") {
      if (matches(row, cond as Where)) return false;
      continue;
    }
    if (cond && typeof cond === "object" && !(cond instanceof Date) && RELATIONS[k] && !("is" in (cond as Row))) {
      const [table, local, remote] = RELATIONS[k]!;
      const rel = (currentTables?.get(table) ?? []).find((r) => r[remote] === row[local]);
      if (!rel || !matches(rel, cond as Where)) return false;
      continue;
    }
    if (cond && typeof cond === "object" && "is" in (cond as Row) && RELATIONS[k]) {
      const [table, local, remote] = RELATIONS[k]!;
      const exists = (currentTables?.get(table) ?? []).some((r) => r[remote] === row[local]);
      if ((cond as Row).is === null ? exists : !exists) return false;
      continue;
    }
    if (cond && typeof cond === "object" && !(cond instanceof Date) && !Object.keys(cond).some((o) => ["in", "notIn", "not", "contains", "startsWith", "gt", "gte", "lt", "lte"].includes(o))) {
      // compound unique key, e.g. productId_lang_textHash
      if (!matches(row, cond as Where)) return false;
      continue;
    }
    if (!cmp(row[k], cond)) return false;
  }
  return true;
}

// relation name -> [table, local key, remote key]
const RELATIONS: Record<string, [string, string, string]> = {
  alert: ["alert", "alertId", "id"],
  leaflet: ["leafletText", "id", "productId"],
  member: ["member", "memberId", "id"],
  household: ["household", "householdId", "id"],
};

function withIncludes(row: Row, include: Record<string, unknown> | undefined, tables: Map<string, Row[]>): Row {
  if (!include) return { ...row };
  const out: Row = { ...row };
  for (const key of Object.keys(include)) {
    const rel = RELATIONS[key];
    if (!rel) continue;
    const [table, local, remote] = rel;
    const hit = (tables.get(table) ?? []).find((r) => r[remote] === row[local]);
    out[key] = hit ? { ...hit } : null;
  }
  return out;
}

function model(name: string, tables: Map<string, Row[]>) {
  currentTables = tables;
  const rows = () => {
    if (!tables.has(name)) tables.set(name, []);
    return tables.get(name)!;
  };
  let seq = 0;
  const applyData = (row: Row, data: Row) => {
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === "object" && !(v instanceof Date) && "increment" in (v as Row)) row[k] = (row[k] as number) + ((v as Row).increment as number);
      else row[k] = v;
    }
    if ("updatedAt" in row || name === "pack" || name === "person") row.updatedAt = new Date();
    return row;
  };
  const sort = (list: Row[], orderBy?: Record<string, "asc" | "desc">) => {
    if (!orderBy) return list;
    const [[k, dir]] = Object.entries(orderBy) as [[string, string]];
    return [...list].sort((a, b) => {
      const x = a[k] instanceof Date ? (a[k] as Date).getTime() : (a[k] as number);
      const y = b[k] instanceof Date ? (b[k] as Date).getTime() : (b[k] as number);
      return dir === "desc" ? (y > x ? 1 : y < x ? -1 : 0) : x > y ? 1 : x < y ? -1 : 0;
    });
  };
  return {
    async create({ data }: { data: Row }) {
      const now = new Date();
      const row: Row = { ...(DEFAULTS[name] ?? {}), createdAt: now, addedAt: now, grantedAt: now, requestedAt: now, fetchedAt: now, firstSeenAt: now, lastSeenAt: now, startedAt: now, joinedAt: now, startAt: now, updatedAt: now, ...(name === "diaryEntry" ? { at: now } : {}), ...data };
      if (row.id === undefined && !KEY_IDS[name]) row.id = INT_IDS.has(name) ? ++seq : randomUUID();
      rows().push(row);
      return { ...row };
    },
    async findUniqueOrThrow(args: { where: Where; include?: Record<string, unknown> }) {
      const r = rows().find((x) => matches(x, args.where));
      if (!r) throw new Error(`${name} not found`);
      return withIncludes(r, args.include, tables);
    },
    async groupBy() {
      return [];
    },
    async findUnique({ where, include }: { where: Where; include?: Record<string, unknown> }) {
      const r = rows().find((x) => matches(x, where));
      return r ? withIncludes(r, include, tables) : null;
    },
    async findFirst({ where, orderBy, include }: { where?: Where; orderBy?: Record<string, "asc" | "desc">; include?: Record<string, unknown> } = {}) {
      const r = sort(rows().filter((x) => matches(x, where)), orderBy)[0];
      return r ? withIncludes(r, include, tables) : null;
    },
    async findMany({ where, orderBy, take, include }: { where?: Where; orderBy?: Record<string, "asc" | "desc">; take?: number; include?: Record<string, unknown> } = {}) {
      return sort(rows().filter((x) => matches(x, where)), orderBy)
        .slice(0, take ?? 10_000)
        .map((r) => withIncludes(r, include, tables));
    },
    async count({ where }: { where?: Where } = {}) {
      return rows().filter((x) => matches(x, where)).length;
    },
    async update({ where, data }: { where: Where; data: Row }) {
      const r = rows().find((x) => matches(x, where));
      if (!r) throw new Error(`${name} not found`);
      return { ...applyData(r, data) };
    },
    async upsert({ where, create, update }: { where: Where; create: Row; update: Row }) {
      const r = rows().find((x) => matches(x, where));
      if (r) return { ...applyData(r, update) };
      const now = new Date();
      const row: Row = { ...(DEFAULTS[name] ?? {}), createdAt: now, at: now, updatedAt: now, ...create };
      if (row.id === undefined && !KEY_IDS[name]) row.id = randomUUID();
      rows().push(row);
      return { ...row };
    },
    async updateMany({ where, data }: { where?: Where; data: Row }) {
      const list = rows().filter((x) => matches(x, where));
      list.forEach((r) => applyData(r, data));
      return { count: list.length };
    },
    async deleteMany({ where }: { where?: Where } = {}) {
      const keep = rows().filter((x) => !matches(x, where));
      const n = rows().length - keep.length;
      tables.set(name, keep);
      return { count: n };
    },
  };
}

export function fakeDb() {
  const tables = new Map<string, Row[]>();
  const names = ["household", "member", "refreshToken", "person", "product", "leafletText", "pack", "schedule", "alert", "alertMatch", "snap", "document", "explainCache", "event", "outputReport", "nafdacReportDraft", "otpChallenge", "syncRun", "consent", "deletionRequest", "usageDay", "auditLog", "agentRun", "approval", "systemState", "notification", "notificationSend", "pushDevice", "exportRequest", "broadcast", "doseLog", "clientError", "family", "familyMember", "familyInvite", "entitlement", "subscription", "sponsorBatch", "sponsorCode", "diaryEntry", "reading", "clinicShare", "fastingPlan", "ruleSignoff", "supportTicket", "adminRole", "translationString", "labResult", "immunisation", "agentAction", "pilotTurn", "pilotProposal", "restriction"] as const;
  const client: Record<string, unknown> = { tables };
  for (const n of names) client[n] = model(n, tables);
  client.$executeRawUnsafe = async () => 0;
  client.$queryRawUnsafe = async () => [];
  return client as unknown as { [K in (typeof names)[number]]: ReturnType<typeof model> } & { tables: Map<string, Row[]> };
}
