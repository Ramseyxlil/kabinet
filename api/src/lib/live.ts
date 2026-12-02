// Live updates for Mission control through Azure Web PubSub (Free tier). The API and the Function
// App publish small events ("an agent acted", "a new approval"); open Mission control pages listen
// and reload what they show. Events carry names and counts only, never personal or health data.
// Auth is the apps' managed identities (local keys are off on the service).
import { azureCredential } from "./azure.js";

const HUB = "admin";
const API_VERSION = "2024-01-01";

export type LiveEvent =
  | { type: "agent_action"; agent: string; action: string; status: string }
  | { type: "approval"; status: string }
  | { type: "flags" }
  | { type: "pilot_note"; from: string };

type Publisher = (e: LiveEvent) => Promise<void>;
let override: Publisher | undefined;
export function setLivePublisher(p: Publisher | undefined): void {
  override = p;
}

const endpoint = () => (process.env.WEB_PUBSUB_ENDPOINT ?? "").replace(/\/$/, "");

async function bearer(): Promise<string> {
  const t = await azureCredential().getToken("https://webpubsub.azure.com/.default");
  if (!t) throw new Error("no Web PubSub token");
  return t.token;
}

/** Fire and forget: a missed event only means a page reloads on its next minute timer. */
export function publishLive(e: LiveEvent): void {
  if (override) {
    void override(e).catch(() => undefined);
    return;
  }
  const base = endpoint();
  if (!base) return;
  void (async () => {
    const r = await fetch(`${base}/api/hubs/${HUB}/:send?api-version=${API_VERSION}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${await bearer()}`, "Content-Type": "application/json" },
      body: JSON.stringify(e),
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) throw new Error(`web pubsub ${r.status}`);
  })().catch((err) => console.error("live publish failed", String(err).slice(0, 200)));
}

/** A one-hour client URL for a signed-in admin, or null when live updates are not set up. */
export async function liveClientUrl(userId: string): Promise<string | null> {
  const base = endpoint();
  if (!base) return null;
  const r = await fetch(`${base}/api/hubs/${HUB}/:generateToken?api-version=${API_VERSION}&userId=${encodeURIComponent(userId)}&minutesToExpire=60`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await bearer()}` },
    signal: AbortSignal.timeout(5000),
  });
  if (!r.ok) throw new Error(`web pubsub token ${r.status}`);
  const { token } = (await r.json()) as { token: string };
  return `${base.replace(/^https/, "wss")}/client/hubs/${HUB}?access_token=${encodeURIComponent(token)}`;
}
