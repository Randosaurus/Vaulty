// Notes this device keeps about work it began on a letter or a mail (Prüfrunde 6): only ids (and for a letter
// the version of its mark on the server), never content. A note that is still there at the next start means this
// device broke off (tab closed, crashed, frozen); a mark on the server without a note of this device means
// another device is at it.

const KEY = { reading: "vaulty-reading", mailParse: "vaulty-mail-parse" } as const;
export type NoteList = keyof typeof KEY;

function load(list: NoteList): Record<string, string> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY[list]) ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((e): e is [string, string] => typeof e[1] === "string"));
  } catch {
    return {};
  }
}

function store(list: NoteList, notes: Record<string, string>): void {
  try {
    const ids = Object.keys(notes);
    if (ids.length) localStorage.setItem(KEY[list], JSON.stringify(Object.fromEntries(ids.slice(-200).map((id) => [id, notes[id]]))));
    else localStorage.removeItem(KEY[list]);
  } catch {
    /* storage full or blocked: then this device simply has no note (as before these notes existed) */
  }
}

/** The note for `id` (its value, "" when it has none), or undefined when there is no note. */
export const noteOf = (list: NoteList, id: string): string | undefined => load(list)[id];

export function addNote(list: NoteList, id: string, value = ""): void {
  const notes = load(list);
  delete notes[id]; // newest last, so the cut at 200 drops the oldest
  store(list, { ...notes, [id]: value });
}

export function dropNote(list: NoteList, id: string): void {
  const notes = load(list);
  if (id in notes) {
    delete notes[id];
    store(list, notes);
  }
}

/** Answer of `whileHeld` when another tab of this device holds the lock. */
export const HELD_ELSEWHERE = Symbol("held elsewhere");

/**
 * Runs `work` while this tab holds the lock `name`; other tabs of this device see it held and get HELD_ELSEWHERE
 * without running. The browser frees the lock by itself when the tab closes or crashes, so a note together with
 * a free lock means "broken off", a note with a held lock means "another tab is at it". Without locks in the
 * browser every tab counts as alone.
 */
export async function whileHeld<T>(name: string, work: () => Promise<T>): Promise<T | typeof HELD_ELSEWHERE> {
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  if (!locks) return work();
  return locks.request(name, { ifAvailable: true }, (lock) => (lock ? work() : HELD_ELSEWHERE));
}
