// Pages the owner hid in a letter (NEXTSTEPS 7, 10.12.2026). They stay stored but are left out of the
// view, the download, printing and "Neu lesen". The list is locked in the letter's meta like everything else.
// Pure module (no DOM): also runs in Node for tests.
//
// A key names one page as shown: "<stored>:<n>". <stored> is the position of the stored file in the letter
// (the server only ever adds pages at the end, so it never changes), <n> the page inside that file, counted
// from 1 (a photo has only page 1). Only the letter's own pages and the text of a mail can be hidden, never a
// mail attachment, so "<stored>:<n>" of a mail always means a page of its text.

/** At most this many keys are kept (a letter shows at most a few hundred pages). */
const MAX_KEYS = 2000;
const KEY = /^\d{1,4}:\d{1,4}$/;

export const pageKey = (stored: number, n: number): string => `${stored}:${n}`;

/**
 * A mail attachment whose preview the owner left open (open_attachments in the meta, 10.12.2026):
 * "<stored>:<part>", <part> = its position among the parts the mail opens into (0 is the mail text).
 */
export const attachmentKey = (stored: number, part: number): string => `${stored}:${part}`;

/** A stored list of keys as it may come from an older or damaged meta: only well-formed keys, each once. */
export function cleanKeys(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === "string" && KEY.test(item) && !out.includes(item)) out.push(item);
    if (out.length >= MAX_KEYS) break;
  }
  return out;
}

/** Stored file names (page_names in the meta): strings only, without control or path signs, short. */
export function cleanNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_KEYS).map((name) =>
    typeof name === "string" ? name.replace(/[\x00-\x1f\x7f؜‎‏‪-‮⁦-⁩\\/:*?"<>|]+/g, "_").trim().slice(0, 180) : "");
}

/** The list with `key` in it (on = true: page hidden, attachment open) or taken out (on = false). */
export function setKey(list: readonly string[], key: string, on: boolean): string[] {
  const rest = list.filter((k) => k !== key);
  return on ? [...rest, key] : rest;
}

/** 0-based indices of the hidden pages of stored file `stored` (for cutting them out of a PDF). */
export function hiddenIndices(list: readonly string[], stored: number): number[] {
  const prefix = `${stored}:`;
  return list
    .filter((k) => k.startsWith(prefix))
    .map((k) => Number(k.slice(prefix.length)) - 1)
    .filter((i) => i >= 0)
    .sort((a, b) => a - b);
}

/** The pages of a file with `total` pages that are still shown, as 0-based indices. */
export function shownIndices(total: number, skip: readonly number[]): number[] {
  return [...Array(Math.max(0, total)).keys()].filter((i) => !skip.includes(i));
}

/** "1 Seite" / "3 Seiten" */
export const pagesWord = (n: number): string => (n === 1 ? "1 Seite" : `${n} Seiten`);
