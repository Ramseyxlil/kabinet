import type { Db } from "./db.js";
import { getState, setState } from "./agents.js";

// Operator controls, stored in SystemState ("app-controls") and cached briefly in each instance.

export const FEATURES = [
  "snaps", "explanations", "documents", "signups", "sharing", "notify_push", "notify_sms", "notify_email",
  // v1.1.0
  "family_care", "paywall_family_care", "refill", "clash_watch", "side_effect_diary", "doctor_card", "clinic_qr",
  "fasting_mode", "monthly_sweep", "voice_first", "home_widget", "weekly_voice_digest", "pgx_checks",
  "antibiotic_course", "malaria_nudge", "discharge_mode", "bp_sugar_log", "pharmacy_check",
  // v2.0
  "ask_kabinet", "health_profile", "immunisation", "home_products", "who_alerts", "pharmacy_finder", "leaflet_interactions", "family_duplicates",
] as const;
export type Feature = (typeof FEATURES)[number];
export type Lang2 = { en: string; pcm: string };

export type AppControls = {
  maintenance: { on: boolean; message: Lang2; until: string | null };
  features: Record<Feature, Flag>;
  /** Below this the app must update. */
  minVersion: string;
  /** Below this the app suggests an update. */
  latestVersion: string;
  banner: { level: "info" | "warning" | "critical"; text: Lang2; link: string | null; expiresAt: string | null } | null;
  billing: Billing;
};

/**
 * Family Care subscription settings. Product and base plan ids live here and in admin, never in
 * the app; the app shows Play's live price from the Billing library. `listPrices` is what was set
 * in Play Console, for admin and the report only.
 */
export type Billing = {
  productId: string;
  basePlans: { monthly: string; yearly: string };
  trialDays: number;
  /** When the paywall turns on: launch_free families keep Family Care forever, or for graceDays. */
  earlyFamilies: { mode: "forever" | "grace"; graceDays: number };
  listPrices: Record<string, { monthly: string; yearly: string }>;
};

/**
 * One feature flag. `on` is the master switch. When on, `allowList` (member ids) always gets it,
 * then `rolloutPct` decides for everyone else by a stable hash, and `minAppVersion` keeps it from
 * older apps that do not have the feature. Resolved on the server; the app only sees on or off.
 */
export type Flag = { on: boolean; message: Lang2; rolloutPct?: number; minAppVersion?: string | null; allowList?: string[] };

const offMsg = (what: string): Lang2 => ({ en: `${what} is paused for now. Please try again later.`, pcm: `${what} don pause for now. Abeg try again later.` });

export const DEFAULT_CONTROLS: AppControls = {
  maintenance: { on: false, message: { en: "Kabinet is being updated. Please check back soon.", pcm: "We dey update Kabinet. Abeg check back soon." }, until: null },
  features: {
    snaps: { on: true, message: offMsg("Checking medicines") },
    explanations: { on: true, message: offMsg("How-to-take explanations") },
    documents: { on: true, message: offMsg("Reading documents") },
    signups: { on: true, message: { en: "New sign-ups are paused for now. You can still check medicines.", pcm: "New sign-up don pause for now. You fit still check medicine." } },
    sharing: { on: true, message: offMsg("Sharing") },
    notify_push: { on: true, message: offMsg("Push notifications") },
    notify_sms: { on: true, message: offMsg("SMS") },
    notify_email: { on: true, message: offMsg("Email") },
    family_care: { on: true, message: offMsg("Family Care"), minAppVersion: "1.1.0" },
    paywall_family_care: { on: false, message: offMsg("Subscriptions"), minAppVersion: "1.1.0" },
    refill: { on: true, message: offMsg("Refill reminders"), minAppVersion: "1.1.0" },
    clash_watch: { on: true, message: offMsg("Cabinet clash watch"), minAppVersion: "1.1.0" },
    side_effect_diary: { on: true, message: offMsg("The diary"), minAppVersion: "1.1.0" },
    doctor_card: { on: true, message: offMsg("The doctor visit card"), minAppVersion: "1.1.0" },
    clinic_qr: { on: false, message: offMsg("Clinic view"), minAppVersion: "1.1.0" },
    fasting_mode: { on: false, message: offMsg("Fasting mode"), minAppVersion: "1.1.0" },
    monthly_sweep: { on: true, message: offMsg("The monthly sweep"), minAppVersion: "1.1.0" },
    voice_first: { on: true, message: offMsg("Voice-first mode"), minAppVersion: "1.1.0" },
    home_widget: { on: true, message: offMsg("The home screen widget"), minAppVersion: "1.1.0" },
    weekly_voice_digest: { on: true, message: offMsg("The weekly voice digest"), minAppVersion: "1.1.0" },
    pgx_checks: { on: false, message: offMsg("G6PD and genotype checks"), minAppVersion: "1.1.0" },
    antibiotic_course: { on: true, message: offMsg("The antibiotic course tracker"), minAppVersion: "1.1.0" },
    malaria_nudge: { on: true, message: offMsg("The malaria test reminder"), minAppVersion: "1.1.0" },
    discharge_mode: { on: true, message: offMsg("Discharge mode"), minAppVersion: "1.1.0" },
    bp_sugar_log: { on: true, message: offMsg("The BP and sugar log"), minAppVersion: "1.1.0" },
    pharmacy_check: { on: false, message: offMsg("The pharmacy licence check"), minAppVersion: "1.1.0" },
    ask_kabinet: { on: true, message: offMsg("Ask Kabinet"), minAppVersion: "2.0.0" },
    health_profile: { on: true, message: offMsg("The health profile"), minAppVersion: "2.0.0" },
    // Rules need the owner's approval in Mission control before they are switched on.
    immunisation: { on: false, message: offMsg("The immunisation tracker"), minAppVersion: "2.0.0" },
    home_products: { on: true, message: offMsg("Home products"), minAppVersion: "2.0.0" },
    who_alerts: { on: true, message: offMsg("WHO alerts"), minAppVersion: "2.0.0" },
    pharmacy_finder: { on: true, message: offMsg("The pharmacy finder"), minAppVersion: "2.0.0" },
    leaflet_interactions: { on: false, message: offMsg("Leaflet interaction checks"), minAppVersion: "2.0.0" },
    // Safety principle 6, a new rule: off until the owner approves it.
    family_duplicates: { on: false, message: offMsg("Family-wide duplicate checks") },
  },
  minVersion: "1.0.0",
  latestVersion: "1.1.0",
  banner: null,
  billing: {
    productId: "family_care",
    basePlans: { monthly: "monthly", yearly: "yearly" },
    trialDays: 30,
    earlyFamilies: { mode: "forever", graceDays: 30 },
    listPrices: { NG: { monthly: "NGN 1,500", yearly: "NGN 15,000" }, GB: { monthly: "GBP 3.99", yearly: "GBP 39.90" }, US: { monthly: "USD 4.99", yearly: "USD 49.90" } },
  },
};

let cache: { at: number; value: AppControls } | undefined;
let dbGetter: (() => Db) | undefined;
export function setControlsDb(f: () => Db): void {
  dbGetter = f;
}

export async function getControls(d?: Db, maxAgeMs = 30_000): Promise<AppControls> {
  if (cache && Date.now() - cache.at < maxAgeMs) return cache.value;
  const db = d ?? dbGetter?.();
  if (!db) return DEFAULT_CONTROLS;
  const stored = await getState<Partial<AppControls> | null>(db, "app-controls", null).catch(() => null);
  const value: AppControls = {
    ...DEFAULT_CONTROLS,
    ...(stored ?? {}),
    maintenance: { ...DEFAULT_CONTROLS.maintenance, ...(stored?.maintenance ?? {}) },
    billing: { ...DEFAULT_CONTROLS.billing, ...(stored?.billing ?? {}), earlyFamilies: { ...DEFAULT_CONTROLS.billing.earlyFamilies, ...(stored?.billing?.earlyFamilies ?? {}) } },
    features: Object.fromEntries(FEATURES.map((f) => [f, { ...DEFAULT_CONTROLS.features[f], ...(stored?.features?.[f] ?? {}) }])) as AppControls["features"],
  };
  // An expired maintenance window or banner switches itself off.
  if (value.maintenance.on && value.maintenance.until && new Date(value.maintenance.until).getTime() < Date.now()) value.maintenance = { ...value.maintenance, on: false };
  if (value.banner?.expiresAt && new Date(value.banner.expiresAt).getTime() < Date.now()) value.banner = null;
  cache = { at: Date.now(), value };
  return value;
}

export async function saveControls(d: Db, c: AppControls): Promise<void> {
  await setState(d, "app-controls", c);
  cache = { at: Date.now(), value: c };
}

export function clearControlsCache(): void {
  cache = undefined;
}

/** Compares dotted versions: -1, 0 or 1. */
export function cmpVersion(a: string, b: string): number {
  const pa = a.split(".").map((x) => parseInt(x, 10) || 0);
  const pb = b.split(".").map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

/** Masks an email or phone for admin lists: a***@g***.com, +234***4567. */
export function maskIdentity(id: string): string {
  if (id.includes("@")) {
    const [u, dom] = id.split("@") as [string, string];
    const [host, ...tld] = dom.split(".");
    return `${u.slice(0, 1)}***@${(host ?? "").slice(0, 1)}***.${tld.join(".")}`;
  }
  return `${id.slice(0, 4)}***${id.slice(-4)}`;
}


/** Who is asking, for flag targeting. */
export type FlagSubject = { memberId?: string | null; deviceId?: string | null; appVersion?: string | null };

/** Stable 0 to 99 bucket for a subject and flag, so a rollout percentage keeps the same people in. */
export function rolloutBucket(feature: string, subject: string): number {
  let h = 0x811c9dc5;
  for (const c of `${feature}:${subject}`) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % 100;
}

/**
 * The paywall for one account: on for everyone, or on only for the owner's test accounts on its
 * allow list while it stays off for everyone else ("turn the paywall on for my account only").
 * The list may hold member ids and device ids.
 */
export function paywallOnFor(c: AppControls, memberIds: Array<string | null | undefined>): boolean {
  const f = c.features.paywall_family_care;
  return f.on || memberIds.some((m) => !!m && (f.allowList ?? []).includes(m));
}

/** Whether one flag is on for this subject. */
export function flagOn(feature: Feature, f: Flag, who: FlagSubject): boolean {
  if (!f.on) return false;
  if (f.minAppVersion && who.appVersion && cmpVersion(who.appVersion, f.minAppVersion) < 0) return false;
  if (who.memberId && f.allowList?.includes(who.memberId)) return true;
  const pct = f.rolloutPct ?? 100;
  if (pct >= 100) return true;
  if (pct <= 0) return false;
  const subject = who.memberId ?? who.deviceId ?? "";
  return subject !== "" && rolloutBucket(feature, subject) < pct;
}

/** The features this subject sees: on or off and the message, nothing about targeting. */
export function resolveFeatures(c: AppControls, who: FlagSubject & { allowIds?: string[] }): Record<Feature, { on: boolean; message: Lang2 }> {
  const on = (k: Feature) => {
    // The paywall has its own rule: on for everyone, or for the owner's account and phones on the
    // allow list while it stays off for everyone else. flagOn() alone would say off for them.
    if (k === "paywall_family_care") {
      const f = c.features[k];
      if (f.minAppVersion && who.appVersion && cmpVersion(who.appVersion, f.minAppVersion) < 0) return false;
      return paywallOnFor(c, [who.memberId, who.deviceId, ...(who.allowIds ?? [])]);
    }
    return flagOn(k, c.features[k], who);
  };
  return Object.fromEntries(FEATURES.map((k) => [k, { on: on(k), message: c.features[k].message }])) as Record<Feature, { on: boolean; message: Lang2 }>;
}
