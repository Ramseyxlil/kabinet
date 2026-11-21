// Polite fetch for public NAFDAC sites: clear User-Agent, at most one request per second
// per host, retries with exponential backoff on 429 and 5xx.

export const USER_AGENT = `KabinetBot/1.0 (+${process.env.PUBLIC_BASE_URL ?? "https://kabinet.azurewebsites.net"}; contact: abdulrafiu@izusoft.tech)`;

const lastHit = new Map<string, number>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function politeFetch(url: string, init: RequestInit = {}, opts: { minGapMs?: number; retries?: number } = {}): Promise<Response> {
  const host = new URL(url).host;
  const gap = opts.minGapMs ?? 1000;
  const retries = opts.retries ?? 4;
  for (let attempt = 0; ; attempt++) {
    const wait = (lastHit.get(host) ?? 0) + gap - Date.now();
    if (wait > 0) await sleep(wait);
    lastHit.set(host, Date.now());
    let res: Response | undefined;
    try {
      res = await fetch(url, {
        ...init,
        headers: { "User-Agent": USER_AGENT, ...(init.headers ?? {}) },
        signal: AbortSignal.timeout(60_000),
      });
    } catch (e) {
      if (attempt >= retries) throw e;
    }
    if (res && res.status !== 429 && res.status < 500) return res;
    if (attempt >= retries) {
      if (res) return res;
      throw new Error(`fetch failed: ${url}`);
    }
    const retryAfter = Number(res?.headers.get("retry-after") ?? 0) * 1000;
    await sleep(Math.max(retryAfter, 2000 * 2 ** attempt));
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "-", rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', hellip: "..." };

export function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n: string) => ENTITIES[n.toLowerCase()] ?? m);
}

export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
      .replace(/<\/(p|div|li|tr|h\d|br)>|<br\s*\/?>/gi, "\n")
      .replace(/<\/t[dh]>/gi, " | ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/�/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}
