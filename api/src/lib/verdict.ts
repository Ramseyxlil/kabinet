import type { Lang, RuleHit } from "../rules/engine.js";

export type Verdict = "green" | "amber" | "red";
export type Reason = { code: string; severity: Verdict; text: Record<Lang, string> };

export type VerdictInput = {
  nrnRead: boolean;
  product: { nrn: string; name: string; status: string | null; expiryDate: Date | null } | null;
  packExpiry: Date | null;
  hits: RuleHit[];
  /** The person checked against (null when just checking the medicine). */
  personName?: string | null;
  now?: Date;
};

export const DISCLAIMER: Record<Lang, string> = {
  en: "Kabinet checks NAFDAC registration, alerts and the pack label. It doesn't diagnose and doesn't replace your pharmacist or doctor.",
  pcm: "Kabinet dey check NAFDAC registration, alerts and wetin dey the pack label. E no dey diagnose sickness and e no fit replace your pharmacist or doctor.",
};

export const HEADLINES: Record<Verdict, Record<Lang, string>> = {
  green: { en: "Registered and in date", pcm: "E dey registered and e never expire" },
  amber: { en: "We could not confirm this one", pcm: "We no fit confirm this one" },
  red: { en: "Do not take this. Talk to a pharmacist or doctor today.", pcm: "No take am. Talk to pharmacist or doctor today." },
};

const fmt = (d: Date) => d.toISOString().slice(0, 10);

/** Verdicts come from code only: Greenbook lookup, approved alerts, parsed expiry and the rules engine. */
export function decideVerdict(input: VerdictInput): { verdict: Verdict; reasons: Reason[] } {
  const now = input.now ?? new Date();
  const reasons: Reason[] = input.hits.map((h) => ({ code: h.ruleId, severity: h.severity, text: h.text }));

  if (!input.nrnRead) {
    reasons.push({
      code: "NRN_UNREADABLE",
      severity: "amber",
      text: {
        en: "We could not read the NAFDAC number clearly. Type it in from the pack, or ask your pharmacist to check it.",
        pcm: "We no fit read the NAFDAC number well. Type am from the pack, or make your pharmacist check am.",
      },
    });
  } else if (!input.product) {
    reasons.push({
      code: "NOT_IN_GREENBOOK",
      severity: "amber",
      text: {
        en: "We could not find this NAFDAC number in NAFDAC's Greenbook. This does not mean the medicine is bad. Some real products are missing from the Greenbook. Ask your pharmacist to check it.",
        pcm: "We no see this NAFDAC number for NAFDAC Greenbook. E no mean say the medicine bad. Some correct products no dey the Greenbook. Make your pharmacist check am.",
      },
    });
  } else {
    const status = (input.product.status ?? "").toLowerCase();
    const regLapsed = input.product.expiryDate && input.product.expiryDate.getTime() < now.getTime();
    if (!status) {
      // An unknown registration status is not a passed check (no false green).
      reasons.push({
        code: "REGISTRATION_UNKNOWN",
        severity: "amber",
        text: {
          en: "The Greenbook does not say whether this registration is active. Ask your pharmacist to check it.",
          pcm: "The Greenbook no talk whether this registration still dey active. Make your pharmacist check am.",
        },
      });
    } else if (status !== "active") {
      reasons.push({
        code: "REGISTRATION_NOT_ACTIVE",
        severity: "amber",
        text: {
          en: `The Greenbook lists this product's registration as "${input.product.status}". Ask your pharmacist to check it.`,
          pcm: `The Greenbook talk say this product registration na "${input.product.status}". Make your pharmacist check am.`,
        },
      });
    } else if (regLapsed) {
      reasons.push({
        code: "REGISTRATION_LAPSED",
        severity: "amber",
        text: {
          en: `The Greenbook shows this registration ended on ${fmt(input.product.expiryDate!)}. It may be under renewal. Ask your pharmacist.`,
          pcm: `The Greenbook show say this registration end for ${fmt(input.product.expiryDate!)}. Dem fit dey renew am. Ask your pharmacist.`,
        },
      });
    } else {
      reasons.push({
        code: "REGISTERED",
        severity: "green",
        text: {
          en: `Registered with NAFDAC as ${input.product.nrn} (${input.product.name}).`,
          pcm: `E dey registered with NAFDAC as ${input.product.nrn} (${input.product.name}).`,
        },
      });
    }
  }

  if (!input.packExpiry) {
    reasons.push({
      code: "EXPIRY_UNREADABLE",
      severity: "amber",
      text: {
        en: "We could not read the expiry date. Check it on the pack before you take it.",
        pcm: "We no fit read the expiry date. Check am for the pack before you take am.",
      },
    });
  } else if (input.packExpiry.getTime() >= now.getTime()) {
    reasons.push({
      code: "IN_DATE",
      severity: "green",
      text: { en: `In date until ${fmt(input.packExpiry)}.`, pcm: `E never expire. E go reach ${fmt(input.packExpiry)}.` },
    });
  } else if (!input.hits.some((h) => h.ruleId === "R2_EXPIRED")) {
    // Rule R2 normally reports this. If it did not run, a past expiry must still never be green.
    reasons.push({
      code: "R2_EXPIRED",
      severity: "red",
      text: {
        en: `This pack expired on ${fmt(input.packExpiry)}. Do not take it. Talk to a pharmacist or doctor today about a fresh pack.`,
        pcm: `This pack don expire since ${fmt(input.packExpiry)}. No take am. Talk to pharmacist or doctor today make dem give you new one.`,
      },
    });
  }

  if (!input.hits.some((h) => h.ruleId === "R3_NAFDAC_ALERT") && input.nrnRead) {
    reasons.push({
      code: "NO_ALERT",
      severity: "green",
      text: { en: "Not on any NAFDAC alert we have checked.", pcm: "E no dey any NAFDAC alert wey we don check." },
    });
  }

  // The fourth check for green: nothing in the rules fired. Say what was checked, and for whom.
  if (input.hits.length === 0) {
    reasons.push(
      input.personName
        ? {
            code: "NO_RULE_HIT",
            severity: "green",
            text: {
              en: `Checked for ${input.personName}: age, pregnancy, allergies and their other medicines. Nothing was flagged.`,
              pcm: `We check am for ${input.personName}: age, belle, allergy and their other medicine. Nothing show.`,
            },
          }
        : {
            code: "NO_PERSON_CHECKED",
            severity: "green",
            text: {
              en: "Checked the medicine only. Choose who it is for to also check age, allergies and other medicines.",
              pcm: "We check only the medicine. Choose who e be for, make we also check age, allergy and other medicine.",
            },
          },
    );
  }

  const verdict: Verdict = reasons.some((r) => r.severity === "red")
    ? "red"
    : reasons.some((r) => r.severity === "amber")
      ? "amber"
      : "green";
  const order: Record<Verdict, number> = { red: 0, amber: 1, green: 2 };
  reasons.sort((a, b) => order[a.severity] - order[b.severity]);
  return { verdict, reasons };
}
