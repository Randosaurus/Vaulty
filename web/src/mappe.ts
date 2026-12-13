// Keeps the server informed for the Totmannschalter and feeds the Notfallmappe page:
// - sign of life every time the Tresor is opened (main.ts calls afterOpening); if it does not arrive
//   while the Mappe is on, a hint stays on screen with "Erneut versuchen" (Prüfrunde 2, B1)
// - suggestions for the owner's list from the opened letters. Since 08.12.2026 the list is kept by hand:
//   nothing goes in or out without the owner (ENTSCHEIDUNGEN.md, "Notfall").
// - hidden suggestions are locked with the Schlüssel: they hold the numbers the owner chose to keep out.

import { getNotfall, signOfLife, currentUserId } from "./api";
import { listLetters, isTrashed, type Letter } from "./letters";
import { entryFromLetter, isNumberFact, relatedCancellation, suggestions, type Entry, type ListInput, type Suggestion } from "./notfall";
import { b64u, lockSecret, openSecret, type Wrap } from "./vault";
import { closeNotice, notice } from "./ui";
import * as session from "./session";

function toListInput(letter: Letter): ListInput {
  return {
    id: letter.record.id,
    folder: letter.meta.folder,
    sender: letter.meta.sender,
    title: letter.pub.title,
    facts: letter.meta.facts,
    trashed: isTrashed(letter),
    docDate: letter.meta.doc_date,
    created: letter.record.created,
    contractEnded: letter.meta.contract_ended,
  };
}

const readable = (letter: Letter) => !letter.broken && !letter.metaBroken;

async function openedLetters(): Promise<ListInput[]> {
  return (await listLetters()).filter(readable).map(toListInput);
}

export async function findRelatedCancellation(letter: Letter): Promise<string | undefined> {
  if (letter.broken || letter.metaBroken || isTrashed(letter) || !letter.meta.sender || !letter.meta.facts.some(isNumberFact)) return;
  return relatedCancellation(toListInput(letter), await openedLetters())?.id;
}

// ---- Suggestions ----

const HIDDEN_PURPOSE = "mappe-hidden";
/** Enough for years of hidden suggestions; the oldest go first (short keys: far below the server's 64 KB). */
const MAX_HIDDEN = 400;

/** Hidden suggestions are kept as short fingerprints of their key (sender and number), not the key itself. */
async function hiddenKey(key: string): Promise<string> {
  return b64u(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))).slice(0, 22);
}

export async function openHidden(wrap: Wrap | null): Promise<Set<string>> {
  if (!wrap) return new Set();
  const list: unknown = JSON.parse(await openSecret(wrap, session.getDataKey(), currentUserId(), HIDDEN_PURPOSE));
  return new Set(Array.isArray(list) ? list.filter((key): key is string => typeof key === "string") : []);
}

export async function lockHidden(keys: Set<string>): Promise<Wrap | null> {
  const list = [...keys].slice(-MAX_HIDDEN);
  return list.length ? lockSecret(JSON.stringify(list), session.getDataKey(), currentUserId(), HIDDEN_PURPOSE) : null;
}

/** Unreadable letters are left out quietly: a suggestion is only a suggestion. Keys come back as fingerprints. */
export async function currentSuggestions(entries: Entry[], hidden: Set<string>): Promise<Suggestion[]> {
  const found = await Promise.all(suggestions(await openedLetters(), entries, new Set())
    .map(async (s) => ({ ...s, key: await hiddenKey(s.key) })));
  return found.filter((s) => !hidden.has(s.key));
}

// ---- "In Notfallmappe" on a letter ----

let pending: Entry | undefined;

/** Opens the Mappe with an entry prefilled from this letter; the owner adjusts it and adds it there. */
export function startEntryFromLetter(letter: Letter): void {
  pending = entryFromLetter(toListInput(letter));
  window.location.hash = "#/notfall/mappe";
}

export function takePendingEntry(): Entry | undefined {
  const entry = pending;
  pending = undefined;
  return entry;
}

// ---- Sign of life ----

/** Sign of life; if it does not arrive while the Mappe is on, a hint with "Erneut versuchen" stays. */
async function sendSignOfLife(): Promise<void> {
  try {
    // No time back means nothing was stored: that only fits when there is no Mappe (Prüfrunde 3, A12).
    if (!(await signOfLife()) && (await getNotfall()).exists) throw new Error("Lebenszeichen nicht gespeichert");
    closeNotice("lebenszeichen");
  } catch (err) {
    console.warn("Lebenszeichen ging nicht raus:", err);
    if (!session.isUnlocked()) return;
    const data = await getNotfall().catch(() => null);
    if (data && (!data.exists || !data.aktiv)) return;
    notice("lebenszeichen", "Dein Lebenszeichen ist nicht angekommen. Für die Notfallmappe zählt dieses Öffnen deshalb noch nicht.",
      [{ label: "Erneut versuchen", run: () => void sendSignOfLife() }]);
  }
}

export function afterOpening(): void {
  void sendSignOfLife();
}
