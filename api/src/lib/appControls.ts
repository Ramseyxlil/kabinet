import type { Db } from "./db.js";
import { getState, setState } from "./agents.js";

// Operator controls, stored in SystemState ("app-controls") and cached briefly in each instance.

export const FEATURES = ["snaps", "explanations", "documents", "signups", "sharing", "notify_push", "notify_sms", "notify_email"] as const;
export type Feature = (typeof FEATURES)[number];
export type Lang2 = { en: string; pcm: string };

export type AppControls = {
  maintenance: { on: boolean; message: Lang2; until: string | null };
  features: Record<Feature, { on: boolean; message: Lang2 }>;
  /** Below this the app must update. */
  minVersion: string;
  /** Below this the app suggests an update. */
  latestVersion: string;
  banner: { level: "info" | "warning" | "critical"; text: Lang2; link: string | null; expiresAt: string | null } | null;
};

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
  },
  minVersion: "1.0.0",
  latestVersion: "1.0.2",
  banner: null,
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
