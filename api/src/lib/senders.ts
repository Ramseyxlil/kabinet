import { createHmac } from "node:crypto";
import { SmsClient } from "@azure/communication-sms";
import { azureCredential, getSecret } from "./azure.js";
import { env } from "./config.js";
import { setPushSender, setSmsSender, type Priority, type PushSender, type SmsSender } from "./notify.js";

// Push: Azure Notification Hubs with FCM v1. The hub's connection string is a Key Vault secret
// (`notification-hub-connection`), read with managed identity.
// SMS: Azure Communication Services Messaging Connect (partner Infobip), alphanumeric sender "KABINET".
// Off until SMS_ALERTS_ENABLED=true and the partner key is in Key Vault (`sms-partner-key`).

export const NH_HUB = process.env.NOTIFICATION_HUB_NAME ?? "kabinet";

type Conn = { endpoint: string; keyName: string; key: string };
function parseConn(c: string): Conn {
  const parts = Object.fromEntries(c.split(";").filter(Boolean).map((kv) => [kv.slice(0, kv.indexOf("=")), kv.slice(kv.indexOf("=") + 1)]));
  return { endpoint: String(parts.Endpoint ?? "").replace("sb://", "https://"), keyName: parts.SharedAccessKeyName ?? "", key: parts.SharedAccessKey ?? "" };
}

export function sasToken(uri: string, keyName: string, key: string, ttlSec = 3600): string {
  const target = encodeURIComponent(uri.toLowerCase());
  const expiry = Math.floor(Date.now() / 1000) + ttlSec;
  const sig = encodeURIComponent(createHmac("sha256", key).update(`${target}\n${expiry}`).digest("base64"));
  return `SharedAccessSignature sr=${target}&sig=${sig}&se=${expiry}&skn=${keyName}`;
}

/**
 * The app's channel for a push (the app creates the same ids): NAFDAC alerts, family (missed dose
 * chain, invites) or updates. Critical pushes always go to alerts.
 */
export function pushChannel(m: { deepLink?: string; priority: Priority }): "alerts" | "family" | "general" {
  if (m.priority === "critical" || m.deepLink?.startsWith("kabinet://alert/")) return "alerts";
  if (m.deepLink?.startsWith("kabinet://family/") || m.deepLink?.startsWith("kabinet://join/")) return "family";
  return "general";
}

/**
 * FCM v1 payload for Notification Hubs. The tag is what the push is about (for example
 * "alert:<id>"): the app's own notice about the same thing uses the same tag, so the two replace
 * each other on the phone instead of showing twice. Lock screen visibility is private.
 */
export function fcmV1Payload(m: { title: string; body: string; deepLink?: string; priority: Priority }) {
  const channel = pushChannel(m);
  const link = m.deepLink?.startsWith("kabinet://") ? m.deepLink.slice("kabinet://".length) : "";
  const slash = link.indexOf("/");
  const tag = link ? (slash < 0 ? `${link}:` : `${link.slice(0, slash)}:${link.slice(slash + 1)}`) : undefined;
  return {
    message: {
      notification: { title: m.title, body: m.body },
      android: {
        priority: m.priority === "critical" ? "HIGH" : "NORMAL",
        notification: {
          channel_id: channel,
          icon: "ic_stat_kabinet",
          color: "#1F8A5B",
          visibility: "PRIVATE",
          ...(tag ? { tag } : {}),
        },
      },
      data: { deepLink: m.deepLink ?? "", priority: m.priority, channel, ...(tag ? { tag } : {}) },
    },
  };
}

export class NotificationHubsPush implements PushSender {
  private async conn(): Promise<Conn | null> {
    const c = await getSecret("notification-hub-connection").catch(() => "");
    return c ? parseConn(c) : null;
  }
  async enabled() {
    return (process.env.PUSH_ENABLED ?? "true") === "true" && !!(await this.conn());
  }
  /**
   * Sends to specific app installations by their installation tags. Notification Hubs allows 20
   * tags in one expression, so larger sets go in batches of 20 (newest devices first).
   */
  async send(installationIds: string[], m: { title: string; body: string; deepLink?: string; priority: Priority }) {
    const c = (await this.conn())!;
    const uri = `${c.endpoint}${NH_HUB}/messages/?api-version=2020-06`;
    const ids: string[] = [];
    for (let i = 0; i < installationIds.length; i += 20) {
      const tags = installationIds.slice(i, i + 20).map((x) => `$InstallationId:{${x}}`).join(" || ");
      const r = await fetch(uri, {
        method: "POST",
        headers: {
          Authorization: sasToken(`${c.endpoint}${NH_HUB}`, c.keyName, c.key),
          "Content-Type": "application/json;charset=utf-8",
          "ServiceBusNotification-Format": "fcmv1",
          "ServiceBusNotification-Tags": tags,
        },
        body: JSON.stringify(fcmV1Payload(m)),
      });
      if (r.status >= 300) throw new Error(`notification hubs ${r.status}: ${(await r.text()).slice(0, 300)}`);
      ids.push(r.headers.get("location")?.split("/").pop()?.split("?")[0] ?? `nh-${Date.now()}`);
    }
    return { id: ids.join(",").slice(0, 200) };
  }
  /** Creates or updates the hub installation for a device's FCM token. */
  async upsertInstallation(installationId: string, fcmToken: string, tags: string[]): Promise<void> {
    const c = await this.conn();
    if (!c) throw new Error("push not configured");
    const uri = `${c.endpoint}${NH_HUB}/installations/${installationId}?api-version=2020-06`;
    const r = await fetch(uri, {
      method: "PUT",
      headers: { Authorization: sasToken(`${c.endpoint}${NH_HUB}`, c.keyName, c.key), "Content-Type": "application/json" },
      body: JSON.stringify({ installationId, platform: "fcmv1", pushChannel: fcmToken, tags }),
    });
    if (r.status >= 300) throw new Error(`installation ${r.status}: ${(await r.text()).slice(0, 300)}`);
  }
  async deleteInstallation(installationId: string): Promise<void> {
    const c = await this.conn();
    if (!c) return;
    await fetch(`${c.endpoint}${NH_HUB}/installations/${installationId}?api-version=2020-06`, { method: "DELETE", headers: { Authorization: sasToken(`${c.endpoint}${NH_HUB}`, c.keyName, c.key) } });
  }
}

/** SMS through ACS Messaging Connect (Infobip). Built, tested with a fake, and off by default. */
export class MessagingConnectSms implements SmsSender {
  static SENDER = "KABINET";
  async enabled() {
    if ((process.env.SMS_ALERTS_ENABLED ?? "false") !== "true") return false;
    return !!(await getSecret("sms-partner-key").catch(() => ""));
  }
  async send(to: string, text: string) {
    const client = new SmsClient(env.acsEndpoint, azureCredential());
    const apiKey = await getSecret("sms-partner-key");
    const options = { messagingConnect: { partner: "infobip", partnerParams: { apiKey } } } as Record<string, unknown>;
    const [r] = await client.send({ from: MessagingConnectSms.SENDER, to: [to], message: text }, options as never);
    if (!r?.successful) throw new Error(`sms failed: ${r?.errorMessage ?? "unknown"}`);
    return { id: r.messageId ?? "" };
  }
}

let push: NotificationHubsPush | undefined;
export function hubs(): NotificationHubsPush {
  push ??= new NotificationHubsPush();
  return push;
}

export function configureSenders(): void {
  setPushSender(hubs());
  setSmsSender(new MessagingConnectSms());
}
