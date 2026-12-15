// SPLIT for the mail import (NEXTSTEPS 9, 10.12.2026): a word in the subject makes every attachment of a mail a
// letter of its own, the same rule as "N Briefe" when uploading: every PDF and every other file on its own, all
// images together one letter (more than 30 images: several). The mail itself is then only the envelope and is not filed.
// Pure module (no DOM): also runs in Node for tests.

import { MAX_LETTER_FILES } from "./letter.ts";

/** The word until the owner sets another one (Einstellungen → Mail-Import). */
export const DEFAULT_SPLIT_WORD = "SPLIT";
export const MAX_SPLIT_WORD = 40;

/** The word as typed: one word without spaces; "" = SPLIT is off. Returns an error text for anything else. */
export function cleanSplitWord(input: string): { word: string; error: string } {
  const word = input.trim();
  if (!word) return { word: "", error: "" };
  if (/\s/.test(word)) return { word, error: "Bitte nur ein Wort ohne Leerzeichen." };
  if (word.length > MAX_SPLIT_WORD) return { word, error: `Höchstens ${MAX_SPLIT_WORD} Zeichen.` };
  return { word, error: "" };
}

/**
 * The word stands in the subject as a word of its own, written exactly like that (case counts, the owner's
 * wish): "SPLIT Gehalt", "Gehalt SPLIT 2025" and "WG: Gehalt SPLIT" do; "split", "SPLITTER" and "AB-SPLIT2" do not.
 */
export function subjectHasWord(subject: string, word: string): boolean {
  if (!word) return false;
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}_-])${escaped}(?![\\p{L}\\p{N}_-])`, "u").test(subject);
}

/**
 * The two words of the settings (SPLIT and the word for confidential mails) in a mail's whole subject, never in the
 * title cut to 300 characters: a word at the end of a long subject counts too (Prüfrunde 8).
 */
export function subjectWords(subject: string | undefined, split: string, secret: string): { split: boolean; secret: boolean } {
  return { split: subjectHasWord(subject ?? "", split), secret: subjectHasWord(subject ?? "", secret) };
}

export interface SplitFile {
  /** bytes as they came in the mail */
  bytes: Uint8Array<ArrayBuffer>;
  /** "application/pdf", "image/…" or anything else (from the file's own first bytes, not from the mail) */
  mime: string;
  filename: string;
  /** embedded in the mail text (e.g. a logo in a signature): belongs to the mail, not a letter of its own */
  related: boolean;
}

/**
 * The letters a SPLIT mail becomes, each a list of files, in the order of the attachments (the images where
 * the first image was). Fewer than two letters: nothing to split, the mail is filed as one letter as before.
 */
export function splitGroups(files: SplitFile[]): SplitFile[][] {
  const groups: SplitFile[][] = [];
  let images: SplitFile[] | null = null;
  for (const file of files) {
    if (file.related) continue;
    if (file.mime.startsWith("image/")) {
      // A letter holds at most MAX_LETTER_FILES: more images make a second images letter (Prüfrunde 5).
      if (!images || images.length >= MAX_LETTER_FILES) { images = []; groups.push(images); }
      images.push(file);
    } else {
      groups.push([file]);
    }
  }
  return groups;
}

/**
 * Letter ids for the parts of a SPLIT mail. The last part keeps the mail's own id: the server takes the mail out
 * of the queue only once a letter with that id exists, and the import treats such a mail as done. So the other
 * parts are made first, with ids that are the same on every try (and on every device), so a retry after a
 * break only adds what is missing.
 */
export async function splitIds(mailId: string, count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < count - 1; i++) {
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`tresor-split:${mailId}:${i}`)));
    ids.push(Array.from(hash.slice(0, 15), (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join(""));
  }
  ids.push(mailId);
  return ids;
}
