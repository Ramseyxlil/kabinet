import { EmailClient } from "@azure/communication-email";
import { SmsClient } from "@azure/communication-sms";
import { azureCredential, getSecret } from "./azure.js";
import { env } from "./config.js";

export type Channel = "email" | "sms";

/** Sends a one-time code. Implementations: ACS Email (v1 default) and ACS SMS (behind OTP_SMS_ENABLED). */
export interface OtpProvider {
  channel: Channel;
  send(to: string, code: string, lang: "en" | "pcm"): Promise<void>;
}

export class AcsEmailOtpProvider implements OtpProvider {
  channel = "email" as const;
  private client = new EmailClient(env.acsEndpoint, azureCredential());
  async send(to: string, code: string, lang: "en" | "pcm") {
    const subject = lang === "pcm" ? `Your Kabinet code na ${code}` : `Your Kabinet code is ${code}`;
    const body =
      lang === "pcm"
        ? `Your Kabinet sign-in code na ${code}. E go expire after 5 minutes. If no be you ask for am, just ignore this email.`
        : `Your Kabinet sign-in code is ${code}. It expires in 5 minutes. If you did not ask for it, you can ignore this email.`;
    const poller = await this.client.beginSend({
      senderAddress: env.acsEmailSender,
      recipients: { to: [{ address: to }] },
      content: { subject, plainText: body },
    });
    const r = await poller.pollUntilDone();
    if (r.status !== "Succeeded") throw new Error(`email send ${r.status}`);
  }
}

/**
 * ACS SMS. ACS cannot deliver to +234 today (see docs/DECISIONS.md), so this stays behind
 * OTP_SMS_ENABLED. It needs a sender that can reach Nigeria, e.g. Messaging Connect.
 */
export class AcsSmsOtpProvider implements OtpProvider {
  channel = "sms" as const;
  private client = new SmsClient(env.acsEndpoint, azureCredential());
  async send(to: string, code: string, lang: "en" | "pcm") {
    const from = await getSecret("sms-sender");
    const message = lang === "pcm" ? `Kabinet code: ${code}. E go expire for 5 min.` : `Kabinet code: ${code}. Expires in 5 min.`;
    const [r] = await this.client.send({ from, to: [to], message });
    if (!r?.successful) throw new Error(`sms send failed: ${r?.errorMessage ?? "unknown"}`);
  }
}

const providers = new Map<Channel, OtpProvider>();
export function otpProvider(channel: Channel): OtpProvider {
  if (channel === "sms" && !env.otpSmsEnabled) throw new Error("SMS sign-in is not available yet");
  let p = providers.get(channel);
  if (!p) {
    p = channel === "email" ? new AcsEmailOtpProvider() : new AcsSmsOtpProvider();
    providers.set(channel, p);
  }
  return p;
}
export function setOtpProvider(p: OtpProvider): void {
  providers.set(p.channel, p);
}

/** Lower-cases emails; turns Nigerian local numbers into E.164. Returns null if invalid. */
export function normalizeIdentity(channel: Channel, raw: string): string | null {
  const v = raw.trim();
  if (channel === "email") {
    const e = v.toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 200 ? e : null;
  }
  let d = v.replace(/[\s()-]/g, "");
  if (/^0\d{10}$/.test(d)) d = `+234${d.slice(1)}`;
  else if (/^234\d{10}$/.test(d)) d = `+${d}`;
  return /^\+\d{10,15}$/.test(d) ? d : null;
}
