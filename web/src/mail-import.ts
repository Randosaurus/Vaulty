import { ClientResponseError } from "pocketbase";
import { Decrypter } from "age-encryption";
import { acknowledgeMail, getMailPacket, getMailQueue, getVault } from "./api";
import { createLetter, getLetter } from "./letters";
import { emptyMeta } from "./letter";
import { MAIL_MIME } from "./mail-view";
import { splitGroups, splitIds, type SplitFile } from "./mail-split";
import type { MailParseAnswer } from "./mail-parse-worker";
import { openSecretWord, openSplitWord } from "./mail-split-store";
import { readLetter } from "./read-letter";
import * as session from "./session";
import { appIsCurrent } from "./ui";
import { addNote, dropNote, noteOf, whileHeld, HELD_ELSEWHERE } from "./device-notes";

async function getIfPresent(id: string) {
  try { return await getLetter(id); }
  catch (err) {
    if (err instanceof ClientResponseError && err.status === 404) return null;
    throw err;
  }
}

/** A mail the mail reader cannot take apart within this time is filed whole, without its details. */
const MAIL_TIME_LIMIT = 20_000;

/** Subject, sender and text of a mail, and its attachments for SPLIT, worked out in a worker (mail-parse-worker.ts). */
function parseInTime(bytes: Uint8Array, word: string, secretWord: string): Promise<MailParseAnswer> {
  const worker = new Worker(new URL("./mail-parse-worker.ts", import.meta.url), { type: "module" });
  return new Promise<MailParseAnswer>((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false }), MAIL_TIME_LIMIT);
    worker.onmessage = (event: MessageEvent<MailParseAnswer>) => { clearTimeout(timer); resolve(event.data); };
    worker.onerror = () => { clearTimeout(timer); resolve({ ok: false }); };
    worker.postMessage({ bytes, word, secretWord }); // a copy: the mail itself is filed as it came
  }).finally(() => worker.terminate());
}

let pending: Promise<{ imported: number; failed: number }> | null = null;

/** Move encrypted queued mail into ordinary encrypted letters on this device. */
export function importMail(onStored?: () => void): Promise<{ imported: number; failed: number }> {
  if (pending) return pending;
  pending = runImport(onStored).finally(() => { pending = null; });
  return pending;
}

async function runImport(onStored?: () => void) {
  const activeKey = session.getDataKey();
  const stillOpen = () => session.isUnlocked() && session.getDataKey() === activeKey;
  const decrypter = new Decrypter();
  decrypter.addIdentity(session.getMailKeys().identity);
  const inbox = await getMailQueue();
  // SPLIT (NEXTSTEPS 9): a word that cannot be opened means no splitting, the mail is filed whole as before.
  // A vault that cannot be loaded right now (network) is no answer: the mails wait for the next try instead
  // of being filed whole by mistake (Prüfrunde 5).
  let splitWord = "";
  // Stichwort for confidential mails (Schwärzen, Schritt 5); null = stored but cannot be opened: then every mail is
  // filed confidential, never read by mistake.
  let secretWord: string | null = "";
  if (inbox.pending.length) {
    // An old tab after an update cannot open the mails properly (SPLIT would be filed whole): they wait for
    // a tab on the current version, the hint "Bitte neu laden" says so (Prüfrunde 5).
    if (!(await appIsCurrent())) return { imported: 0, failed: 0 };
    const vault = await getVault().catch(() => undefined);
    if (vault === undefined) return { imported: 0, failed: inbox.pending.length };
    splitWord = await openSplitWord(vault).catch(() => "");
    secretWord = await openSecretWord(vault).catch(() => null);
  }
  let imported = 0;
  let failed = 0;
  for (const id of inbox.pending) {
    if (!stillOpen()) break;
    // Another tab of this device is importing this same mail right now: it is left to that one.
    const outcome = await whileHeld(`vaulty-mail-${id}`, () => importOne(id)).catch(() => "failed" as const);
    if (outcome === HELD_ELSEWHERE) continue;
    if (outcome === "stop" || !stillOpen()) break;
    if (outcome === "failed") failed++;
    else imported += outcome.length;
  }
  return { imported, failed };

  /** One queued mail: the ids of the letters made from it, "stop" to leave it and the rest queued. */
  async function importOne(id: string): Promise<string[] | "stop" | "failed"> {
    try {
      const alreadyStored = await getIfPresent(id);
      if (alreadyStored?.broken || alreadyStored?.metaBroken) throw new Error("Vorhandener Brief nicht lesbar.");
      let made: string[] = [];
      if (!alreadyStored) {
        const packet = await getMailPacket(id);
        if (!stillOpen()) return "stop";
        const raw = new Uint8Array(await decrypter.decrypt(packet));
        if (raw.length > 25 * 1024 * 1024) throw new Error("Mail ist zu groß.");
        // Unreadable or too slow: the mail is filed whole as "Importierte Mail" (Prüfrunde 5). Also when taking it
        // apart broke off on this device before (tab crashed or closed): it is not taken apart again (Prüfrunde 6).
        const brokeOffHere = noteOf("mailParse", id) !== undefined;
        let parsed: MailParseAnswer = { ok: false };
        if (!brokeOffHere) {
          addNote("mailParse", id);
          parsed = await parseInTime(raw, splitWord, secretWord ?? "");
          dropNote("mailParse", id);
          // A mail reader that did not answer can mean an old tab that no longer finds it (Prüfrunde 6): then the
          // mail stays queued for a tab on the current version instead of being filed whole.
          if (!parsed.ok && !(await appIsCurrent(true))) return "stop";
        }
        const details = parsed.ok ? parsed.details : undefined;
        if (!stillOpen()) return "stop";
        // Confidential: the word in the subject; a mail whose subject cannot be read counts as confidential too
        // while the word is set. It then waits for its black boxes, nothing of it goes to the AI before.
        // Looked for in the whole subject (the worker), not in the title cut to 300 characters (Prüfrunde 8).
        const confidential = secretWord === null || (secretWord !== "" && (!parsed.ok || parsed.secret));
        const subject = withoutWord(details?.title ?? "", secretWord ?? "");
        const groups = parsed.ok && parsed.files.length ? splitGroups(parsed.files) : [];
        if (groups.length > 1) {
          made = await fileSplit(id, groups, subject, splitWord, confidential, onStored, stillOpen);
        } else {
          const meta = { ...(details?.meta ?? emptyMeta()), confidential };
          await createOnce(id, () => createLetter([{ mime: MAIL_MIME, bytes: raw }], id, (details ? subject || "Mail ohne Betreff" : "Importierte Mail"), meta));
          made = [id];
          onStored?.();
        }
        dropNote("mailParse", id);
      }
      if (!stillOpen()) return "stop";
      await acknowledgeMail(id);
      for (const letterId of made) {
        if (!stillOpen()) break;
        await readLetter(letterId);
      }
      return made;
    } catch {
      return stillOpen() ? "failed" : "stop";
    }
  }
}

/** The subject without the Stichwort (it was only meant for Vaulty). */
function withoutWord(subject: string, word: string): string {
  return word ? subject.split(/\s+/).filter((w) => w !== word).join(" ").trim() : subject;
}

/** Creates a letter unless another unlocked device has already created this same one meanwhile. */
async function createOnce(id: string, create: () => Promise<unknown>): Promise<void> {
  try {
    await create();
  } catch (err) {
    const concurrent = await getIfPresent(id);
    if (!concurrent || concurrent.broken || concurrent.metaBroken) throw err;
  }
}

/**
 * A SPLIT mail: every group of attachments becomes a letter of its own (mail-split.ts), the mail itself is not
 * filed. The part with the mail's own id comes last, so a mail counts as done only once all parts exist; parts
 * already made in an earlier, broken-off try are kept. Returns the ids of the letters made now.
 */
async function fileSplit(
  mailId: string, groups: SplitFile[][], subject: string, word: string, confidential: boolean,
  onStored: (() => void) | undefined, stillOpen: () => boolean
): Promise<string[]> {
  const ids = await splitIds(mailId, groups.length);
  // A first title until the AI has read the letter: the file name, for the images the subject without the word.
  const imagesTitle = subject.split(/\s+/).filter((w) => w !== word).join(" ").trim() || "Bilder aus Mail";
  const made: string[] = [];
  for (const [i, group] of groups.entries()) {
    if (!stillOpen()) throw new Error("Tresor gesperrt.");
    const letterId = ids[i];
    const existing = await getIfPresent(letterId);
    if (existing) {
      if (existing.broken || existing.metaBroken) throw new Error("Vorhandener Brief nicht lesbar.");
      continue;
    }
    const single = group.length === 1 && !group[0].mime.startsWith("image/");
    const title = single ? group[0].filename.replace(/\.[^.]{1,8}$/, "").trim() || group[0].filename : imagesTitle;
    const visual = (f: SplitFile) => f.mime === "application/pdf" || f.mime.startsWith("image/");
    const meta = { ...emptyMeta(), page_names: group.map((f) => (visual(f) ? "" : f.filename)), confidential };
    await createOnce(letterId, () => createLetter(group.map((f) => ({ mime: f.mime, bytes: f.bytes })), letterId, title.slice(0, 300), meta));
    made.push(letterId);
    onStored?.();
  }
  return made;
}
