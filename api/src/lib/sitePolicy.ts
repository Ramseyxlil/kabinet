import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The Content Security Policy for the API, admin and approval pages (sent by helmet). */
export const BASE_DIRECTIVES = {
  defaultSrc: ["'self'"],
  baseUri: ["'self'"],
  fontSrc: ["'self'"],
  formAction: ["'self'"],
  frameAncestors: ["'none'"],
  imgSrc: ["'self'", "data:", "blob:", "https://*.blob.core.windows.net"],
  objectSrc: ["'none'"],
  scriptSrc: ["'self'"],
  scriptSrcAttr: ["'none'"],
  styleSrc: ["'self'", "'unsafe-inline'"],
  mediaSrc: ["'self'", "https://*.blob.core.windows.net"],
  connectSrc: ["'self'", "https://login.microsoftonline.com"],
  frameSrc: ["https://login.microsoftonline.com"],
  upgradeInsecureRequests: [] as string[],
};

type Hashes = { script: string[]; style: string[] };
const kebab = (k: string) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** Serialises directives the same way helmet does: `name value value;name;...`. */
export function serialise(d: Record<string, string[]>): string {
  return Object.entries(d)
    .map(([k, v]) => (v.length ? `${kebab(k)} ${v.join(" ")}` : kebab(k)))
    .join(";");
}

/**
 * Policy for one public site page. Stricter than the base: inline scripts and styles are allowed
 * only by the SHA-256 hashes the site build computed for that page, style attributes are not
 * allowed at all, and the site needs no sign-in frames or Azure Blob media.
 */
export function sitePagePolicy(h: Hashes): string {
  return serialise({
    defaultSrc: ["'self'"],
    baseUri: ["'self'"],
    fontSrc: ["'self'"],
    formAction: ["'self'"],
    frameAncestors: ["'none'"],
    imgSrc: ["'self'", "data:"],
    objectSrc: ["'none'"],
    scriptSrc: ["'self'", ...h.script],
    scriptSrcAttr: ["'none'"],
    styleSrc: ["'self'", ...h.style],
    styleSrcAttr: ["'none'"],
    connectSrc: ["'self'"],
    upgradeInsecureRequests: [],
  });
}

/** Reads csp.json from the built site and maps each served path to its page policy. */
export function loadSitePolicies(siteRoot: string): Map<string, string> {
  const map = new Map<string, string>();
  const file = join(siteRoot, "csp.json");
  if (!existsSync(file)) return map;
  const all = JSON.parse(readFileSync(file, "utf8")) as Record<string, Hashes>;
  for (const [page, h] of Object.entries(all)) {
    const policy = sitePagePolicy(h);
    const name = page.replace(/\.html$/, "");
    map.set(page, policy);
    if (name === "index") {
      map.set("/", policy);
      map.set("/index.html", policy);
    } else {
      map.set(`/${name}`, policy);
      map.set(`/${page}`, policy);
    }
  }
  return map;
}
