// The owner's only regular contact is HERALD's Monday email (4 Dec 2026). Anything an agent would
// once have emailed about straight away is noted here instead and goes out in that report, for
// reading, not acting. The agents have already dealt with it.
import type { Db } from "./db.js";
import { getState, setState } from "./agents.js";

export type MondayNote = { at: string; from: string; subject: string; lines: string[]; key?: string };
const KEY = "monday-notes";

/** Adds a note for Monday. A note with a key is kept once per key (later ones are dropped). */
export async function addMondayNote(d: Db, from: string, subject: string, lines: string[], key?: string): Promise<boolean> {
  const notes = await getState<MondayNote[]>(d, KEY, []);
  if (key && notes.some((n) => n.key === key)) return false;
  notes.push({ at: new Date().toISOString(), from, subject: subject.replace(/^Kabinet: /, ""), lines: lines.map((l) => l.slice(0, 500)).slice(0, 6), ...(key ? { key } : {}) });
  await setState(d, KEY, notes.slice(-100));
  return true;
}

/** The notes since the last report, and clears them. */
export async function takeMondayNotes(d: Db): Promise<MondayNote[]> {
  const notes = await getState<MondayNote[]>(d, KEY, []);
  await setState(d, KEY, []);
  return notes;
}
