// Help articles Ask Kabinet can answer from, besides the stored leaflets. About how Kabinet works,
// never medical advice. Indexed into the knowledge store by the Functions knowledge job.
export const HELP_DOCS: { key: string; title: string; text: string }[] = [
  {
    key: "verdicts",
    title: "What green, amber and red mean",
    text: "Green means every check passed: the NAFDAC number was found and is active in NAFDAC's Greenbook, there is no approved NAFDAC alert for it, the expiry date was read and is in date, and nothing was flagged for the person it is for. Amber means something could not be confirmed, for example the number was not found or the expiry could not be read. Amber does not mean the medicine is fake or bad. Check the pack and snap again, or ask your pharmacist. Red means a NAFDAC alert or a safety rule applies. Do not take it, keep the pack, and talk to a pharmacist or doctor today.",
  },
  {
    key: "snap",
    title: "How to snap a medicine",
    text: "Tap Snap in the middle of the bar. Take a photo of the front of the pack, then the side with the NAFDAC number, batch and expiry date. You can also choose a photo from your gallery or type the NAFDAC number. Kabinet shows what it read next to the part of the photo it came from. If it was not sure about the NAFDAC number, batch or expiry, correct it or tick that you checked it against the pack. Then choose who the medicine is for, so the check covers their age, allergies, pregnancy and other medicines.",
  },
  {
    key: "account",
    title: "Do I need an account?",
    text: "No. You can snap, check, keep a cabinet and get reminders on this phone without an account. An account is asked for only when you want to sync to another phone, back up your cabinet, use Family Care, share or export your health profile, pay for a subscription, or see your past support messages. You can continue with Google or use your email. Everything on the phone moves into the account.",
  },
  {
    key: "reminders",
    title: "Reminders and quiet hours",
    text: "When you add a medicine to your cabinet, Kabinet suggests reminder times from the leaflet. You can change them. The first time you set reminders, Kabinet explains why it needs notifications and then Android asks you. Quiet hours (from 22:00 to 07:00 unless you change them in Me) make dose reminders arrive without sound. NAFDAC alerts always sound. On the lock screen a reminder only says Kabinet reminder unless you turn on medicine names in Me.",
  },
  {
    key: "privacy",
    title: "Your privacy",
    text: "Health details are stored only with your consent and are encrypted. They are never sold, never used for adverts or politics, and never written to logs or analytics. You can export all your data or delete it at any time from Me, Privacy. Without an account, your cabinet stays on this phone. Pack photos are deleted after 90 days.",
  },
  {
    key: "recalls",
    title: "NAFDAC recalls and alerts",
    text: "Kabinet checks NAFDAC alerts every hour. When an alert matches a pack in your cabinet, it shows first on Today and in the Recalled filter of your Cabinet, and you get a notification. The alert says what to do. Keep the pack, do not take it, and talk to a pharmacist or doctor today. You can draft a report to NAFDAC from the alert.",
  },
  {
    key: "ask",
    title: "What Ask Kabinet can answer",
    text: "Ask Kabinet answers questions about a medicine only from its stored leaflet, and questions about the app from these help pages. It shows the leaflet words it used and the section they came from. It does not diagnose, does not give doses of its own, and does not replace a pharmacist or doctor. If the answer is not in the leaflet, it says so and suggests asking a pharmacist. If you describe an emergency, it tells you to go to a clinic or pharmacist now.",
  },
];
