import { ConflictError } from "./api";
import { getLetter, isConfidential, isTrashed, listLetters, loadPages, saveLetter, setStatus, type Letter } from "./letters";
import { readWithAi, getApiKey, NoAiKeyError, AiError, AI_MODEL, aiKeyVersion, type AiResult } from "./ai";
import * as session from "./session";
import { freshOwnFolders } from "./own-folders";
import { keepSecrets } from "./letter";
import { titleWithoutSecrets } from "./text-redact";
import { appIsCurrent, errorMessage, isOutdatedApp, knownOutdated } from "./ui";
import { addNote, dropNote, noteOf, whileHeld, HELD_ELSEWHERE } from "./device-notes";

/**
 * What a call of readLetter did. "changed": the letter, or what this tab knows about it, changed (show it anew).
 * "nothing": nothing was done. "elsewhere": another device or another tab of this one is reading it right now.
 */
export type ReadResult = "changed" | "nothing" | "elsewhere";

const reading = new Map<string, Promise<ReadResult>>();
const noKey = new Map<string, number>();
const lastError = new Map<string, string>();
const elsewhere = new Set<string>();
session.onLock(() => { noKey.clear(); lastError.clear(); elsewhere.clear(); });

export const isReading = (id: string) => reading.has(id);
export const waitingForKey = (id: string) => noKey.get(id) === aiKeyVersion();
export const readError = (id: string) => lastError.get(id);
/** At the last look another device (or another tab of this one) was reading the letter. */
export const readingElsewhere = (id: string) => elsewhere.has(id);

/** Not read yet, or a reading began and never finished (see run). */
export const unread = (status: string) => !status || status === "pending" || status === "processing";

/** Details and mail import share the same in-flight read for a letter in this tab. */
export function readLetter(id: string, force = false): Promise<ReadResult> {
  const existing = reading.get(id);
  if (existing) return existing;
  elsewhere.delete(id);
  if (!session.isUnlocked() || (!force && waitingForKey(id))) return Promise.resolve("nothing");
  // An old tab after an update reads nothing until it is reloaded; it only shows the hint again (Prüfrunde 6).
  if (knownOutdated()) {
    void appIsCurrent();
    return Promise.resolve("nothing");
  }
  const task = run(id, force).finally(() => reading.delete(id));
  reading.set(id, task);
  return task;
}

/** How many letters the AI reads at once after opening (OpenAI limits; memory on phones with big PDFs). */
const PARALLEL = 3;

/**
 * A mark "Lesen begonnen" from another device that has not changed for this long counts as broken off. A reading
 * takes a few minutes at most: OpenAI gets 5 (ai.ts), the rest is loading and saving (Prüfrunde 6).
 */
const STALE_AFTER = 10 * 60_000;
const isStale = (letter: Letter) => !(Date.now() - Date.parse(letter.record.updated.replace(" ", "T")) < STALE_AFTER);

/**
 * The mark on the server is this device's own: noted with the version the mark got ("" when it broke off while the
 * mark was being set). A note with another version is old: another device has marked the letter since.
 */
function ownMark(letter: Letter): boolean {
  const note = noteOf("reading", letter.record.id);
  const version = note?.split("|")[0];
  return letter.record.ai_status === "processing" && version !== undefined && (version === "" || version === letter.record.updated);
}

/**
 * The reading failed here but the error could not be saved then (no connection): the note says "<version>|<code>"
 * and the error is saved at the next look, as if the connection had held (Prüfrunde 7).
 */
function unsavedError(letter: Letter): string | undefined {
  const code = noteOf("reading", letter.record.id)?.split("|")[1];
  return code && ownMark(letter) ? code : undefined;
}

/** A reading broke off on this device, or long ago on another one: maybe the letter itself stops Vaulty. */
const suspect = (letter: Letter) => letter.record.ai_status === "processing" && (ownMark(letter) || isStale(letter));

/**
 * After opening Vaulty: every letter the AI has not read yet (e.g. uploaded and the tab closed too early),
 * up to PARALLEL at once. Letters whose reading broke off come last and one at a time, so a letter that stops
 * Vaulty takes no other letter down with it (Prüfrunde 6). Stops when Vaulty is closed or there is no OpenAI key.
 */
export async function readAllUnread(onRead?: () => void): Promise<void> {
  const key = session.getDataKey();
  const stillOpen = () => session.isUnlocked() && session.getDataKey() === key;
  const letters = await listLetters().catch(() => [] as Letter[]);
  const open = letters.filter((l) => !l.broken && !l.metaBroken && !isTrashed(l) && unread(l.record.ai_status));
  let stop = false;
  const readEach = async (todo: string[], parallel: number) => {
    let next = 0;
    const worker = async () => {
      while (!stop && next < todo.length && stillOpen()) {
        const id = todo[next++];
        if (waitingForKey(id)) { stop = true; break; }
        await readLetter(id).catch(() => undefined);
        if (waitingForKey(id)) stop = true; // no OpenAI key: the others would fail the same way
        if (stillOpen()) onRead?.();
      }
    };
    await Promise.all(Array.from({ length: Math.min(parallel, todo.length) }, worker));
  };
  await readEach(open.filter((l) => !suspect(l)).map((l) => l.record.id), PARALLEL);
  await readEach(open.filter(suspect).map((l) => l.record.id), 1);
}

/**
 * Reads one letter. Before that, a mark on the letter on the server says that a reading began (Prüfrunde 5):
 * a file that freezes or crashes the tab would otherwise be read again at every opening, on every device.
 *   ai_status "processing", ai_error ""            first reading began
 *   ai_status "processing", ai_error "abgebrochen" one reading broke off (or "Erneut versuchen"/"Neu lesen"):
 *                                                  this is the last one Vaulty starts by itself
 *   ai_status "error",      ai_error "abgebrochen" given up, the owner can try again by hand
 * Whether a mark means "broke off" or "being read right now" (Prüfrunde 6): this device notes the letter while
 * it reads (device-notes.ts) and holds a lock that the browser frees when the tab closes. Note and free lock:
 * broke off here. Lock held: another tab here is reading. No note: another device is reading, unless the mark
 * is older than STALE_AFTER.
 */
async function run(id: string, force: boolean): Promise<ReadResult> {
  elsewhere.delete(id);
  const result = await whileHeld(`vaulty-read-${id}`, () => readHere(id, force));
  if (result === HELD_ELSEWHERE || result === "elsewhere") {
    elsewhere.add(id);
    return "elsewhere";
  }
  return result;
}

type Mark = { status: Letter["record"]["ai_status"]; code: string };

async function readHere(id: string, force: boolean): Promise<ReadResult> {
  const key = session.getDataKey();
  const stillOpen = () => session.isUnlocked() && session.getDataKey() === key;
  let letter: Letter | undefined;
  let before: Mark | undefined;
  let noted = false; // this tab put the note for this letter (or took over the one from a reading that broke off here)
  let marked = false; // this tab set the mark on the server
  let brokeOffHere = false;
  // The mark could not be changed afterwards (e.g. no connection): the note stays, so this device sees the mark as
  // its own and reads on at the next look instead of waiting 10 minutes for "another device" (Prüfrunde 7).
  let keepNote = false;
  const takeBack = async () => { if (!(await putBack(id, before!))) keepNote = true; };
  try {
    for (let attempt = 1; ; attempt++) {
      letter = await getLetter(id);
      if (!stillOpen() || letter.broken || isTrashed(letter)) return "nothing";
      const { ai_status: status, ai_error: lastCode } = letter.record;
      // Waiting for its black boxes (Schwärzen): never read, not even by "Neu lesen" or "Erneut versuchen".
      if (status === "waiting") return "nothing";
      // Confidential, but its details (and so its black boxes) cannot be opened: never read it unblacked.
      if (isConfidential(letter) && letter.metaBroken) return "nothing";
      // The lock is this tab's, so no other tab here is at it. A try after a conflict keeps what the first one saw.
      brokeOffHere = (brokeOffHere && status === "processing") || ownMark(letter);
      if (!brokeOffHere) dropNote("reading", id); // an old note: finished or marked anew elsewhere meanwhile
      const unsaved = !force && brokeOffHere ? unsavedError(letter) : undefined;
      if (unsaved) {
        await setStatus(letter, "error", unsaved);
        dropNote("reading", id);
        return "changed";
      }
      if (!force && !unread(status)) return "nothing";
      if (status === "processing" && !brokeOffHere && !isStale(letter)) return "elsewhere";
      // An old tab after an update would miss parts it loads only now (Prüfrunde 5): it reads nothing then.
      if (!(await appIsCurrent()) || !stillOpen()) return "nothing";
      before = { status, code: lastCode };
      noKey.delete(id);
      lastError.delete(id);
      // Without a key nothing is read, so no attempt counts.
      if (!(await getApiKey())) throw new NoAiKeyError();
      if (!stillOpen()) return "nothing";
      const brokeOff = status === "processing";
      if (!force && brokeOff && lastCode === "abgebrochen") {
        await setStatus(letter, "error", "abgebrochen");
        dropNote("reading", id);
        return "changed";
      }
      // The note first: a crash right after setting the mark must still read as "broke off here".
      addNote("reading", id);
      noted = true;
      try {
        letter = await setStatus(letter, "processing", force || brokeOff ? "abgebrochen" : "");
        addNote("reading", id, letter.record.updated);
        marked = true;
        break;
      } catch (err) {
        if (!(err instanceof ConflictError) || attempt >= 3) throw err;
        // Changed meanwhile, e.g. another device began reading at the same moment: look again.
        if (!brokeOffHere) {
          dropNote("reading", id);
          noted = false;
        }
      }
    }

    let result: AiResult | undefined;
    for (let round = 1; round <= 4; round++) {
      if (!result) {
        const pages = await loadPages(letter);
        if (!stillOpen()) return "nothing";
        // Hidden pages are not read; the list itself (and which attachments stay open) stays as the owner left it.
        // "Streng vertraulich": only pictures with the black boxes burned in leave the device (Schwärzen).
        result = await readWithAi(pages, letter.meta.hidden_pages, isConfidential(letter) ? { boxes: letter.meta.redactions, texts: letter.meta.redacted_text } : null);
        if (!stillOpen()) return "nothing";
        // A part left out can mean an old tab that no longer finds its readers (Prüfrunde 6): then nothing is saved.
        if (result.meta.ai_skipped.length && !(await appIsCurrent(true))) {
          await takeBack();
          return "nothing";
        }
      }
      const { pub, meta } = await resultFor(letter, result);
      if (!stillOpen()) return "nothing";
      try {
        await saveLetter(letter, pub, meta, { ai_status: "done", ai_error: "" });
        return "changed";
      } catch (err) {
        if (!(err instanceof ConflictError)) throw err;
        // Changed while it was read, e.g. an attachment opened or a page hidden: that is no broken-off reading
        // (Prüfrunde 6). Only an opened or closed attachment: the result still fits. Anything else: read again.
        const fresh = await getLetter(id);
        if (!stillOpen()) return "nothing";
        if (fresh.record.ai_status !== "processing") return "changed"; // finished or given up elsewhere
        if (fresh.broken || fresh.metaBroken || isTrashed(fresh)) {
          await takeBack();
          return "changed";
        }
        if (!sameExceptOpen(letter, fresh)) result = undefined;
        letter = fresh;
      }
    }
    // Changed again and again while it was read: back to unread, read again at the next opening.
    await takeBack();
    return "changed";
  } catch (err) {
    if (!stillOpen() || !letter) return "nothing";
    if (err instanceof ConflictError) return "changed";
    if (err instanceof NoAiKeyError) {
      noKey.set(id, aiKeyVersion());
      if (marked) await takeBack();
      return "changed";
    }
    // Updated while reading: no "Fehler" on the letter, it goes back to how it was and is read after reloading.
    if (marked && (isOutdatedApp(err) || !(await appIsCurrent(true)))) {
      await takeBack();
      return "nothing";
    }
    const code = err instanceof AiError ? err.code : "sonstiges";
    lastError.set(id, errorMessage(err));
    if (marked) {
      if (!(await saveError(id, code))) {
        keepNote = true;
        addNote("reading", id, `${letter.record.updated}|${code}`);
      }
    } else {
      // Failed before the mark: as before, so the page does not start the same failing try again and again.
      try { await setStatus(letter, "error", code); }
      catch { /* The letter may have been edited or removed meanwhile. */ }
    }
    return "changed";
  } finally {
    // Kept when Vaulty was closed meanwhile: the reading broke off here.
    if (noted && stillOpen() && !keepNote) dropNote("reading", id);
  }
}

/**
 * The error on the letter as it is now (a preview opened meanwhile changes it). False when that did not work,
 * e.g. without a connection: the mark then still stands (Prüfrunde 7).
 */
async function saveError(id: string, code: string): Promise<boolean> {
  try {
    const fresh = await getLetter(id);
    if (fresh.record.ai_status === "processing") await setStatus(fresh, "error", code);
    return true;
  } catch (err) {
    return err instanceof ConflictError; // changed once more meanwhile: someone else is at it
  }
}

/** The letter as the AI read it, keeping what the owner chose by hand. */
async function resultFor(letter: Letter, result: AiResult) {
  const pub = { ...result.pub };
  const meta = { ...result.meta, ai_model: AI_MODEL, ai_meta: result.aiMeta, read_pages: letter.record.pages.length, fingerprint: null, hidden_pages: letter.meta.hidden_pages, open_attachments: letter.meta.open_attachments, page_names: letter.meta.page_names, confidential: isConfidential(letter), redactions: letter.meta.redactions, redacted_text: letter.meta.redacted_text };
  // Own folders chosen earlier (by hand or by an earlier reading) stay; the AI only fills an empty list.
  // Checked against a fresh list, so a folder made on another device counts too; when the list cannot be
  // read, the letter keeps what it has (Prüfrunde 4).
  if (letter.meta.own_folders.length) {
    const stored = letter.meta.own_folders;
    const kept = await freshOwnFolders().then((list) => stored.filter((id) => list.some((f) => f.id === id)), () => stored);
    if (kept.length) meta.own_folders = kept;
  }
  // A fixed folder the owner chose by hand stays: the AI may not move the letter again.
  if (letter.meta.folder_manual) {
    meta.folder = letter.meta.folder;
    meta.folder_manual = true;
  }
  // Secrets marked by hand or filled in stay (Schwärzen, Schritt 4); none of them may stand in the title.
  meta.facts = keepSecrets(meta.facts, letter.meta.facts);
  pub.title = titleWithoutSecrets(pub.title, meta.facts, letter.meta.redacted_text);
  // Keep an existing deadline when the model cannot read the new one clearly.
  if (meta.deadline_unclear && letter.pub.deadline) {
    pub.deadline = letter.pub.deadline;
    meta.deadline_kind = letter.meta.deadline_kind;
  }
  return { pub, meta };
}

/** Pages, title, deadline and details the same; only the attachments left open may differ. */
const sameExceptOpen = (a: Letter, b: Letter) => {
  const key = (l: Letter) => JSON.stringify([l.record.pages, l.pub, { ...l.meta, open_attachments: null }]);
  return key(a) === key(b);
};

/** Takes the mark back without counting it: the letter is unread again (or as it was before "Neu lesen"). */
async function putBack(id: string, before: Mark): Promise<boolean> {
  try {
    const fresh = await getLetter(id);
    if (fresh.record.ai_status !== "processing") return true;
    const wasMark = before.status === "processing";
    await setStatus(fresh, wasMark ? "pending" : before.status, wasMark ? "" : before.code);
    return true;
  } catch (err) {
    return err instanceof ConflictError; // changed once more meanwhile; false: e.g. no connection, the mark stands
  }
}
