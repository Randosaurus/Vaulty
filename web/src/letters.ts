// Opening and locking letters on the device. Opened letters and pages live only in memory.
// Everything shown comes from a device holding the Schlüssel: a page that is not locked
// (e.g. slipped in by someone else) is never shown and never sent to the AI.

import {
  documents, newRecordId, createLockedDocument, appendLockedPages, updateDocument, fetchPageFile,
  trashDocument, restoreDocument, deleteDocument, type DocumentRecord,
} from "./api";
import { newDocKey, lockDocKey, openDocKey, lockJson, openJson, lockPage, openPage, isLockedPage, type DocKey } from "./vault";
import { emptyMeta, type LetterMeta, type LetterPublic } from "./letter";
import { ownFolderIds } from "./own-folders-pure";
import { cleanKeys, cleanNames } from "./hidden-pages.ts";
import { cleanRedactions } from "./redact-pure";
import { cleanRedactedTexts } from "./text-redact";
import type { MailLayout } from "./mail-frames";
import * as session from "./session";

export interface Page {
  mime: string;
  bytes: Uint8Array<ArrayBuffer>;
  /** Not locked or damaged: shown as a warning instead of the page, never given to the AI. */
  blocked?: string;
  /** Original attachment name, stored inside the encrypted mail. */
  filename?: string;
  mailBody?: boolean;
  /** Source text and header for imported mail; the generated PDF is for display and export. */
  mailText?: { header: string; body: string };
  /** Where each line of the drawn mail text sits (mail-view.ts): for the red frames around blacked-out passages. */
  mailLayout?: MailLayout;
  /** Position of the stored file this page comes from (set by loadPages; a mail's parts share it). */
  stored?: number;
}

/** A page the owner can hide: the letter's own pages and the text of a mail, not a mail attachment. */
export function isHideablePage(page: Page): boolean {
  return isVisualPage(page) && !page.filename && page.stored !== undefined;
}

export interface Letter {
  record: DocumentRecord;
  pub: LetterPublic;
  meta: LetterMeta;
  docKey: DocKey | null;
  /** The letter itself cannot be opened (no pages, no details). */
  broken: string;
  /** Only the details (KI result, own corrections) cannot be opened; the pages can. */
  metaBroken: boolean;
}

const letters = new Map<string, Letter>();
const pages = new Map<string, Page[]>();
let expandedMail = new WeakMap<Page, Promise<Page[]>>();
session.onLock(() => {
  letters.clear();
  pages.clear();
  expandedMail = new WeakMap();
});
// A late answer after the automatic lock must not refill the caches.
function cacheLetter(id: string, letter: Letter): void {
  if (session.isUnlocked()) letters.set(id, letter);
}
function cachePages(id: string, list: Page[]): void {
  if (session.isUnlocked()) pages.set(id, list);
}

// Someone (e.g. the Notfallmappe list) wants to know when letters changed.
const changeHandlers: (() => void)[] = [];
export function onLettersChanged(handler: () => void): void {
  changeHandlers.push(handler);
}
function changed(): void {
  for (const handler of changeHandlers) handler();
}

const BROKEN = "Dieser Brief lässt sich mit deinem Schlüssel nicht öffnen.";

async function open(record: DocumentRecord): Promise<Letter> {
  const cached = letters.get(record.id);
  if (cached && cached.record.updated === record.updated) return cached;
  const pub: LetterPublic = { title: record.title || "Neuer Brief", deadline: record.deadline || "" };
  let letter: Letter = { record, pub, meta: emptyMeta(), docKey: null, broken: BROKEN, metaBroken: false };
  if (record.key_wrap && record.meta) {
    let docKey: DocKey | null = null;
    try {
      docKey = await openDocKey(record.key_wrap, session.getDataKey(), record.id);
    } catch {
      docKey = null;
    }
    if (docKey) {
      try {
        const opened = await openJson<Partial<LetterMeta> & { own_folder?: string }>(record.meta, docKey, record.id, "meta");
        const { own_folder: _single, ...rest } = opened;
        // An older letter has one own folder ("own_folder"): from now on a list, saved like that next time.
        const meta: LetterMeta = {
          ...emptyMeta(), ...rest, own_folders: ownFolderIds(opened), hidden_pages: cleanKeys(opened.hidden_pages),
          open_attachments: cleanKeys(opened.open_attachments), page_names: cleanNames(opened.page_names),
          confidential: opened.confidential === true, redactions: cleanRedactions(opened.redactions),
          redacted_text: cleanRedactedTexts(opened.redacted_text),
        };
        letter = { record, pub, meta, docKey, broken: "", metaBroken: false };
      } catch {
        letter = { record, pub, meta: emptyMeta(), docKey, broken: "", metaBroken: true };
      }
    }
  }
  cacheLetter(record.id, letter);
  return letter;
}

/** All letters, including those in the Papierkorb (see isTrashed). */
export async function listLetters(): Promise<Letter[]> {
  const records = await documents().getFullList({ sort: "-created" });
  return Promise.all(records.map(open));
}

export function isTrashed(letter: Letter): boolean {
  return !!letter.record.trashed;
}

/**
 * "Streng vertraulich" (Schwärzen): the mark on the server or the one locked in the letter, whichever says so. So a
 * letter whose details cannot be opened still counts as confidential, and so does one whose server mark was taken.
 */
export function isConfidential(letter: Letter): boolean {
  return !!letter.record.confidential || letter.meta.confidential;
}

export async function getLetter(id: string): Promise<Letter> {
  return open(await documents().getOne(id));
}

/** Locks the pages on this device and stores the new letter. Returns its id. */
export async function createLetter(plainPages: Page[], id = newRecordId(), title = "Neuer Brief", meta = emptyMeta()): Promise<string> {
  const docKey = await newDocKey();
  const keyWrap = await lockDocKey(docKey, session.getDataKey(), id);
  docKey.raw?.fill(0);
  delete docKey.raw;
  const metaWrap = await lockJson(meta, docKey, id, "meta");
  const locked = await Promise.all(plainPages.map((p) => lockPage(p.bytes, p.mime, docKey, id)));
  // "Streng vertraulich" (Schwärzen, NEXTSTEPS 1): it waits for its black boxes from the start.
  const { record, existed } = await createLockedDocument(id, title, keyWrap, metaWrap, locked, meta.confidential);
  if (existed) {
    // An earlier try ("Erneut versuchen" after a lost answer) or another device (the same mail imported twice)
    // stored it first, locked with its own key: this try's key and pages are dropped, the stored letter is opened
    // like any other. Kept, they would lock everything saved later with a key nobody else has (Prüfrunde 6).
    const stored = await open(record);
    if (stored.broken || stored.metaBroken) throw new Error("Ein Brief mit dieser Kennung liegt schon da, lässt sich aber nicht öffnen.");
    changed();
    return id;
  }
  cachePages(id, plainPages);
  cacheLetter(id, { record, pub: { title: record.title, deadline: "" }, meta, docKey, broken: "", metaBroken: false });
  changed();
  return id;
}

function remember(letter: Letter, record: DocumentRecord, changes: Partial<Letter> = {}): Letter {
  const updated: Letter = { ...letter, ...changes, record };
  cacheLetter(record.id, updated);
  changed();
  return updated;
}

/** Saves title/deadline (readable for reminders) and everything else locked. Throws ConflictError if changed meanwhile. */
export async function saveLetter(
  letter: Letter,
  pub: LetterPublic,
  meta: LetterMeta,
  status?: { ai_status: DocumentRecord["ai_status"]; ai_error: string },
  /** "Streng vertraulich" switched in "Bearbeiten" (Schwärzen, Schritt 6); the server then lets it wait. */
  confidential?: boolean
): Promise<Letter> {
  if (!letter.docKey) throw new Error("Dieser Brief kann nicht gespeichert werden.");
  // Unreadable details are never overwritten by an edit (Prüfrunde 3, A11); only reading the letter
  // again (with a status) makes them anew.
  if (letter.metaBroken && !status) throw new Error("Die Angaben dieses Briefs lassen sich nicht öffnen. „Neu lesen“ legt sie neu an.");
  const id = letter.record.id;
  const metaWrap = await lockJson(meta, letter.docKey, id, "meta");
  const record = await updateDocument(letter.record, {
    title: pub.title || "Neuer Brief", deadline: pub.deadline, meta: metaWrap, ...(status ?? {}),
    ...(confidential === undefined ? {} : { confidential }),
  });
  return remember(letter, record, { pub: { title: record.title, deadline: record.deadline || "" }, meta, metaBroken: false });
}

export async function setStatus(letter: Letter, ai_status: DocumentRecord["ai_status"], ai_error = ""): Promise<Letter> {
  return remember(letter, await updateDocument(letter.record, { ai_status, ai_error }));
}

export async function appendPages(letter: Letter, plainPages: Page[]): Promise<Letter> {
  if (!letter.docKey) throw new Error("An diesen Brief kann nichts angehängt werden.");
  const id = letter.record.id;
  const known = pages.get(id);
  const locked = await Promise.all(plainPages.map((p) => lockPage(p.bytes, p.mime, letter.docKey!, id)));
  const record = await appendLockedPages(letter.record, locked, isConfidential(letter));
  if (known && known.length === letter.record.pages.length) cachePages(id, [...known, ...plainPages]);
  return remember(letter, record);
}

/** All pages of a letter, opened on this device. Pages that are not properly locked come back blocked. */
async function loadStoredPages(letter: Letter): Promise<Page[]> {
  const id = letter.record.id;
  const known = pages.get(id);
  if (known && known.length === letter.record.pages.length) return known;
  if (!letter.docKey) throw new Error(BROKEN);
  const out: Page[] = [];
  for (const name of letter.record.pages) {
    const file = await fetchPageFile(letter.record, name);
    if (!isLockedPage(file)) {
      out.push({ mime: "", bytes: new Uint8Array(0), blocked: "Diese Seite ist nicht verschlossen und wird deshalb nicht angezeigt." });
      continue;
    }
    try {
      out.push(await openPage(file, letter.docKey, id));
    } catch {
      out.push({ mime: "", bytes: new Uint8Array(0), blocked: "Diese Seite lässt sich mit deinem Schlüssel nicht öffnen." });
    }
  }
  cachePages(id, out);
  return out;
}

/**
 * The part of its stored file a shown page is: a mail opens into its text (0) and its attachments (1, 2, …), a photo
 * or PDF is part 0. Used wherever a black box is placed or looked up (marking, the letter view, reading), so a box
 * always lands on the same page (Schwärzen, redact-pure.ts).
 */
export function partOf(all: readonly Page[], page: Page): number {
  return all.filter((q) => q.stored === page.stored).indexOf(page);
}

export function isVisualPage(page: Page): boolean {
  return !page.blocked && ["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(page.mime);
}

/** All pages as shown, a mail opened into its text and attachments; each knows its stored file (`stored`). */
export async function loadPages(letter: Letter): Promise<Page[]> {
  const stored = await loadStoredPages(letter);
  const result: Page[] = [];
  for (const [i, page] of stored.entries()) {
    if (page.mime !== "message/rfc822") {
      // a file that is no photo or PDF (e.g. Word) shows with its name, like a mail attachment
      const name = !page.blocked && !isVisualPage(page) ? letter.meta.page_names[i] : "";
      result.push(name ? { ...page, stored: i, filename: name } : { ...page, stored: i });
      continue;
    }
    let preview = expandedMail.get(page);
    if (!preview) {
      preview = import("./mail-view").then(({ expandMail }) => expandMail(page));
      expandedMail.set(page, preview);
    }
    result.push(...(await preview).map((part) => ({ ...part, stored: i })));
  }
  return result;
}
export async function moveToTrash(letter: Letter): Promise<Letter> {
  return remember(letter, await trashDocument(letter.record));
}

export async function restoreFromTrash(letter: Letter): Promise<Letter> {
  return remember(letter, await restoreDocument(letter.record));
}

export async function deleteForever(letter: Letter): Promise<void> {
  const id = letter.record.id;
  await deleteDocument(letter.record);
  letters.delete(id);
  pages.delete(id);
  changed();
}
