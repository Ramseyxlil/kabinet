import { EmailClient } from "@azure/communication-email";
import { azureCredential } from "./azure.js";
import { env } from "./config.js";

export const OWNER_EMAIL = process.env.OWNER_EMAIL ?? "abdulrafiu@izusoft.tech";

export type Mail = { to: string; subject: string; text: string; html?: string };

export interface Mailer {
  send(m: Mail): Promise<{ id: string }>;
}

/** The one sending path for every email: sign-in codes, alerts, approvals, digests, privacy and broadcasts. */
export function emailMessage(m: Mail, sender = env.acsEmailSender, replyTo = env.emailReplyTo) {
  if (!sender) throw new Error("ACS_EMAIL_SENDER is not set");
  if (/azurecomm\.net$/i.test(sender)) throw new Error("refusing to send from the Azure managed domain; use the izusoft.tech sender");
  return {
    senderAddress: sender,
    recipients: { to: [{ address: m.to }] },
    replyTo: [{ address: replyTo }],
    content: { subject: m.subject, plainText: m.text, ...(m.html ? { html: m.html } : {}) },
  };
}

class AcsMailer implements Mailer {
  private client = new EmailClient(env.acsEndpoint, azureCredential());
  async send(m: Mail) {
    const poller = await this.client.beginSend(emailMessage(m));
    const r = await poller.pollUntilDone();
    if (r.status !== "Succeeded") throw new Error(`email ${r.status}: ${r.error?.message ?? ""}`);
    return { id: r.id };
  }
}

/** Records mail instead of sending it. Used by tests. */
export class MemoryMailer implements Mailer {
  sent: Mail[] = [];
  async send(m: Mail) {
    this.sent.push(m);
    return { id: `mem-${this.sent.length}` };
  }
}

let mailer: Mailer | undefined;
export function mail(): Mailer {
  mailer ??= new AcsMailer();
  return mailer;
}
export function setMailer(m: Mailer): void {
  mailer = m;
}

const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);

/** Simple, accessible HTML email in Kabinet colours. Buttons are plain links. */
export function emailHtml(o: { heading: string; intro?: string; evidence?: { label: string; value: string; source?: string | null; uncertain?: string | null }[]; rows?: [string, string][]; paragraphs?: string[]; buttons?: { label: string; href: string; tone?: "green" | "red" | "plain" }[]; footer?: string }): string {
  const btn = (b: { label: string; href: string; tone?: string }) => {
    const bg = b.tone === "red" ? "#A11A1A" : b.tone === "plain" ? "#FFFFFF" : "#0E6B4C";
    const fg = b.tone === "plain" ? "#14201B" : "#FFFFFF";
    return `<a href="${esc(b.href)}" style="display:inline-block;margin:6px 8px 6px 0;padding:14px 22px;border-radius:12px;background:${bg};color:${fg};font-weight:700;text-decoration:none;border:1px solid #14201B">${esc(b.label)}</a>`;
  };
  return `<!doctype html><html lang="en"><body style="margin:0;background:#F5F6F2;font-family:Segoe UI,Arial,sans-serif;color:#14201B">
<div style="max-width:620px;margin:0 auto;padding:24px">
<p style="margin:0 0 12px;font-weight:800;color:#0E6B4C;font-size:18px">Kabinet</p>
<div style="background:#FFFFFF;border:1px solid #E1E5DF;border-radius:16px;padding:22px">
<h1 style="font-size:22px;margin:0 0 12px">${esc(o.heading)}</h1>
${o.intro ? `<p style="font-size:16px;line-height:1.5;margin:0 0 14px">${esc(o.intro)}</p>` : ""}
${o.evidence?.length ? `<table role="presentation" style="width:100%;border-collapse:separate;border-spacing:0 8px;margin:0 0 8px">${o.evidence.map((e) => `<tr><td style="padding:10px 12px;border:1px solid ${e.uncertain ? "#E0A84B" : "#E1E5DF"};background:${e.uncertain ? "#FCEFD8" : "#FFFFFF"};border-radius:10px"><div style="color:#4F5A54;font-size:13px">${esc(e.label)}</div><div style="font-weight:700;font-size:16px">${esc(e.value || "(none)")}</div>${e.source ? `<div style="margin-top:6px;font-size:14px;border-left:3px solid #0E6B4C;padding-left:8px">From the notice: &ldquo;${esc(e.source)}&rdquo;</div>` : ""}${e.uncertain ? `<div style="margin-top:6px;font-size:14px;color:#7A4A00;font-weight:700">Check this: ${esc(e.uncertain)}</div>` : ""}</td></tr>`).join("")}</table>` : ""}
${o.rows?.length ? `<table role="presentation" style="width:100%;border-collapse:collapse;margin:0 0 14px">${o.rows.map(([k, v]) => `<tr><td style="padding:6px 8px 6px 0;color:#4F5A54;vertical-align:top;width:34%">${esc(k)}</td><td style="padding:6px 0;font-weight:600">${esc(v)}</td></tr>`).join("")}</table>` : ""}
${(o.paragraphs ?? []).map((p) => `<p style="font-size:15px;line-height:1.5;margin:0 0 12px">${esc(p)}</p>`).join("")}
${o.buttons?.length ? `<div style="margin:16px 0 4px">${o.buttons.map(btn).join("")}</div>` : ""}
</div>
<p style="font-size:13px;color:#4F5A54;margin:14px 0 0">${esc(o.footer ?? "Sent by Kabinet's automated agents.")}</p>
</div></body></html>`;
}
