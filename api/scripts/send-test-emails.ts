// Sends one real example of each email type through the production mailer (same sender, Reply-To and
// templates), so deliverability can be checked in each inbox: sign-in code, critical alert, approval, digest.
//   ACS_ENDPOINT=... ACS_EMAIL_SENDER=kabinet@izusoft.tech tsx scripts/send-test-emails.ts <to> [<to> ...]
// The approval example uses the real layout, but its buttons carry no token and cannot decide anything.
import { emailHtml, mail, type Mail } from "../src/lib/mailer.js";
import { otpEmail } from "../src/lib/otp.js";
import { env } from "../src/lib/config.js";

const to = process.argv.slice(2);
if (!to.length) throw new Error("give at least one recipient");
const stamp = new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";
const disclaimer = "Kabinet checks NAFDAC registration, alerts and the pack label. It doesn't diagnose and doesn't replace your pharmacist or doctor.";
const base = env.publicBaseUrl || "https://<web-app-host>";

function examples(addr: string): Mail[] {
  const alertTitle = "Stop using a medicine: NAFDAC alert";
  const alertBody = "Test message. Grandpa Musa's Artemether/Lumefantrine 80/480 matches a NAFDAC alert. Stop using it and talk to a pharmacist or doctor today.";
  const approvalEvidence = [
    { label: "NAFDAC number", value: "B4-7788", source: "The product bears NAFDAC registration number B4-7788." },
    { label: "Batch", value: "BP240311", source: "Batch number BP240311, manufactured March 2024.", uncertain: "Read from a scanned table; please check" },
  ];
  return [
    { ...otpEmail(addr, "482915", "en"), subject: `Your Kabinet code is 482915 (test ${stamp})` },
    {
      to: addr,
      subject: `${alertTitle} (test ${stamp})`,
      text: `${alertTitle}\n\n${alertBody}\n\nOpen the Kabinet app to see what to do.\n\n${disclaimer}`,
      html: emailHtml({ heading: alertTitle, intro: alertBody, paragraphs: ["Open the Kabinet app to see what to do."], footer: disclaimer }),
    },
    {
      to: addr,
      subject: `Decision needed: Public Alert test (test ${stamp})`,
      text: ["Decision needed: Public Alert test", "", "This is a test of the approval email. The buttons do nothing.", "", ...approvalEvidence.map((e) => `${e.label}: ${e.value}\n  From the notice: "${e.source}"`)].join("\n"),
      html: emailHtml({
        heading: "Decision needed: Public Alert test",
        intro: "This is a test of the approval email layout. The buttons open the approval page but carry no decision.",
        evidence: approvalEvidence,
        buttons: [
          { label: "Approve", href: `${base}/approve/`, tone: "green" },
          { label: "Reject", href: `${base}/approve/`, tone: "plain" },
          { label: "Edit (optional)", href: `${base}/admin/`, tone: "plain" },
        ],
        footer: "Test message from Kabinet.",
      }),
    },
    {
      to: addr,
      subject: `Kabinet weekly digest (test ${stamp})`,
      text: "Kabinet weekly digest\n\nThis is a test of the weekly digest.\nNew households: 0\nSnaps: 0\nAlerts handled: 0",
      html: emailHtml({ heading: "Kabinet weekly digest", paragraphs: ["This is a test of the weekly digest.", "New households: 0", "Snaps: 0", "Alerts handled: 0"], footer: "FYI only. No action needed." }),
    },
  ];
}

for (const addr of to) {
  for (const m of examples(addr)) {
    const r = await mail().send(m);
    console.log(`sent to ${addr.replace(/^(.).*@/, "$1***@")}: ${m.subject.split(" (test")[0]} -> ${r.id}`);
  }
}
process.exit(0);
