// What a letter contains besides its pages, and how an AI answer becomes these fields.
// Pure module (no DOM): also runs in Node for tests.

import type { Redaction } from "./redact-pure";
// The cleanup rules are the same as the former server code (pb_hooks/lib/reader.js toFields).

export interface Fact {
  label: string;
  /** "" only for a secret the AI saw blacked out: the owner fills it in ("eintragen"). */
  value: string;
  /**
   * true: marked secret by hand, or filled in after a blacked-out reading (Schwärzen, Schritt 4). Without it, facts
   * whose label sounds like a secret (PIN, Passwort, ...) count as secret, see isSecretFact. false: switched off by
   * hand, also against the label (the AI sometimes names a plain date "Aktivierungscode gültig bis").
   */
  secret?: boolean;
}

/** What the AI writes where a box covers text (redact-pure.ts, REDACTED_PROMPT). */
export const BLACKED_OUT = "[geschwärzt]";
/** A blacked-out part anywhere in a value ("[geschwärzt] nach 12 Monaten"), also a numbered one from a mail text. */
export const BLACKED_PART = /\[\s*geschw(?:ä|ae)rzt(?:\s+\d+)?\s*\]/iu;

/** Files (photos, scanned pages, PDFs, mail attachments) one letter holds at most: the server's limit (pages, maxSelect). */
export const MAX_LETTER_FILES = 30;
/** Said wherever a letter would get more than MAX_LETTER_FILES. */
export const LETTER_FULL = `Höchstens ${MAX_LETTER_FILES} Seiten pro Brief möglich.`;

/** Everything about a letter that only the devices can read (locked as "meta"). */
export interface LetterMeta {
  sender: string;
  doc_date: string; // "YYYY-MM-DD 12:00:00.000Z" or ""
  folder: string;
  /**
   * The owner chose the fixed folder by hand ("Bearbeiten" or the Mehrfachauswahl): "Neu lesen" then
   * keeps it, the AI may no longer move the letter.
   */
  folder_manual: boolean;
  facts: Fact[];
  has_codes: boolean;
  contract_ended: boolean;
  deadline_kind: "" | "pay" | "valid" | "cancel";
  summary: string;
  keywords: string;
  full_text: string;
  ai_model: string;
  ai_meta: { durationMs?: number; costUsd?: number | null } | null;
  /** The AI saw a deadline but it is no valid date (e.g. "31.04.2026"): shown as "Frist unklar". */
  deadline_unclear: string;
  /** Number of pages the AI read (more pages now = new pages not read yet). 0 = unknown. */
  read_pages: number;
  /** Ids of the Eigene Ordner this letter is in (besides its fixed folder), [] = none. */
  own_folders: string[];
  /** What the AI did not (fully) read at the last reading, as short German notes (Prüfrunde 2, B5). */
  ai_skipped: string[];
  /** Meaning fingerprint for "Vaulty fragen" (B6), null = none yet; see question.ts. */
  fingerprint: Fingerprint | null;
  /** Pages the owner hid ("<stored>:<n>", see hidden-pages.ts); they stay stored, [] = none. */
  hidden_pages: string[];
  /** Mail attachments whose preview stays open ("<stored>:<part>", see hidden-pages.ts), [] = all closed. */
  open_attachments: string[];
  /**
   * File names of stored files that are no photo, PDF or mail (e.g. a Word file from a SPLIT mail), by their
   * position in the letter; "" = none. Shown like a mail attachment (name, Vorschau, Herunterladen).
   */
  page_names: string[];
  /**
   * "Streng vertraulich" (Schwärzen, NEXTSTEPS 1): the AI only ever gets this letter as pictures with the boxes in
   * `redactions` burned in (redact-pure.ts), never a file, a mail text or the text of an attachment.
   */
  confidential: boolean;
  /** The black boxes of a confidential letter, [] = none. */
  redactions: Redaction[];
  /** Secret passages of the mail text of a confidential mail, as marked (text-redact.ts), [] = none. */
  redacted_text: string[];
}

/** model = embedding model, text = hash of the line it was made from, vec = float32 values as base64. */
export interface Fingerprint {
  model: string;
  text: string;
  vec: string;
}

/** What the server may read: title and deadline (for reminders). */
export interface LetterPublic {
  title: string;
  deadline: string;
}

export const FOLDER_KEYS = ["contracts", "insurance", "bank", "salary", "tax", "housing", "health", "ids", "invoices", "other"];
const DEADLINE_KINDS = ["none", "pay", "valid", "cancel"];

export function emptyMeta(): LetterMeta {
  return {
    sender: "",
    doc_date: "",
    folder: "other",
    folder_manual: false,
    facts: [],
    has_codes: false,
    contract_ended: false,
    deadline_kind: "",
    summary: "",
    keywords: "",
    full_text: "",
    ai_model: "",
    ai_meta: null,
    deadline_unclear: "",
    read_pages: 0,
    own_folders: [],
    ai_skipped: [],
    fingerprint: null,
    hidden_pages: [],
    open_attachments: [],
    page_names: [],
    confidential: false,
    redactions: [],
    redacted_text: [],
  };
}

/** Keep the canonical mail body even when the reader returns no transcript. */
export function mailTranscript(mail: string, attachments: string): string {
  const body = mail.replace(/\r\n/g, "\n").trim();
  let transcript = attachments.replace(/\r\n/g, "\n").trim();
  // Some model replies repeat the complete mail verbatim before the attachment text.
  const withoutMailHeading = transcript.replace(/^Mailtext:?\n+/i, "");
  if (withoutMailHeading === body) transcript = "";
  else if (body.length >= 30 && withoutMailHeading.startsWith(body + "\n")) {
    transcript = withoutMailHeading.slice(body.length).trim();
  }
  transcript = transcript.replace(/^Text aus den Anhängen:?\n+/i, "");
  const mailBlock = "Mailtext\n" + (body || "(Kein Nachrichtentext.)");
  return (transcript ? mailBlock + "\n\nText aus den Anhängen\n" + transcript : mailBlock).slice(0, 200000);
}

/** "2026-01-15" -> "2026-01-15 12:00:00.000Z"; "" if that day does not exist (31.04., 29.02.2027). */
export function normDate(value: unknown): string {
  const m = typeof value === "string" ? value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
  if (!m) return "";
  const [year, month, day] = [+m[1], +m[2], +m[3]];
  if (year < 1900 || year > 2200) return "";
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return "";
  return `${m[1]}-${m[2]}-${m[3]} 12:00:00.000Z`;
}

/** "2026-04-31" -> "31.04.2026" for the hint; other text as it came. */
function asGerman(value: string): string {
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : value;
}

function str(value: unknown, max?: number): string {
  const s = value === null || value === undefined ? "" : String(value).trim();
  return max && s.length > max ? s.slice(0, max) : s;
}

/** The JSON object inside an AI reply text. */
export function parseJson(text: string): Record<string, unknown> {
  const t = String(text || "");
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("Die Antwort der KI enthielt kein JSON.");
  return JSON.parse(t.slice(start, end + 1));
}

/**
 * Words that make a fact label a secret (passwords, PINs, codes), shared with the Mappe list (notfall.ts).
 * PIN, PUK and TAN also at the end of a joined word: "KartenPIN", "mTAN", "SMS-TAN" (Prüfrunde 4).
 */
export const SECRET_WORDS = String.raw`\bpin|\bpuk|(?:pin|puk|tan)(?:s|nummer|nr)?(?!\p{L})|passwort|kennwort|password|code|zugang|geheim|sicherheits|freischalt|aktivierung|schlüssel|schluessel`;
const CODE_LABEL = new RegExp(`(${SECRET_WORDS})`, "iu");
/** A value as compared with secrets: "1234-5678", "1234 5678" and "12345678" are the same code (Prüfrunde 4). */
export const secretKey = (value: string) => value.replace(/[\s./-]/g, "").toLowerCase();

/** Secret: marked by hand or blacked out, or its label names a secret, unless switched off by hand. */
export const isSecretFact = (fact: Fact) => fact.secret ?? CODE_LABEL.test(fact.label);
/** The label alone makes this fact secret (the switch in "Bearbeiten" starts on, it can be switched off). */
export const secretByLabel = (label: string) => CODE_LABEL.test(label);

/**
 * The flag "Bearbeiten" stores for the lock: true only where the label does not say it already, or where it was
 * true before (marked by hand, filled in: "Neu lesen" keeps those, a PIN merely named so is read anew); false only
 * where the lock is off although the label sounds secret; otherwise nothing, as the label says.
 */
export function storedSecret(on: boolean, label: string, before: boolean | undefined): boolean | undefined {
  const byLabel = secretByLabel(label);
  if (on) return byLabel && before !== true ? undefined : true;
  return byLabel ? false : undefined;
}

/** Same label, as compared when "Neu lesen" keeps a secret ("PIN", "pin:" and " PIN " are the same). */
const labelKey = (label: string) => label.toLocaleLowerCase("de-DE").replace(/[^\p{L}\p{N}]/gu, "");

/**
 * "Neu lesen" replaces the facts, but secrets marked by hand or filled in stay (Schwärzen, Schritt 4): a new fact
 * with the same label or the same value gives way to the kept one, the others are added at the end.
 */
export function keepSecrets(fresh: Fact[], before: Fact[]): Fact[] {
  const out = fresh.map((f) => ({ ...f }));
  const taken = new Set<number>(); // each fresh fact gives way to one kept secret at most
  const same = (f: Fact, kept: Fact) =>
    labelKey(f.label) === labelKey(kept.label) || (!!kept.value && !!f.value && secretKey(f.value) === secretKey(kept.value));
  for (const kept of before.filter((f) => f.secret === true)) {
    const at = out.findIndex((f, i) => !taken.has(i) && same(f, kept));
    if (at >= 0) out[at] = { ...kept };
    else out.push({ ...kept });
    taken.add(at >= 0 ? at : out.length - 1);
  }
  // Secret by its label only, with a value from an earlier reading: comes back blacked out under the same label
  // (made confidential afterwards, Schritt 6), the known value is filled in, as if entered with "eintragen". A
  // value read anew stays as read (a new PIN is not overwritten by the old one).
  for (const known of before.filter((f) => f.secret === undefined && !!f.value && isSecretFact(f))) {
    const at = out.findIndex((f, i) => !taken.has(i) && f.secret === true && !f.value && labelKey(f.label) === labelKey(known.label));
    if (at < 0) continue;
    out[at] = { ...out[at], value: known.value, secret: true };
    taken.add(at);
  }
  // Switched off by hand ("not secret" against the label): the same fact read again stays not secret. It is only
  // carried over, never added: the AI decides whether it is still there. A blacked-out fact stays secret.
  for (const off of before.filter((f) => f.secret === false)) {
    const at = out.findIndex((f, i) => !taken.has(i) && f.secret !== true && same(f, off));
    if (at < 0) continue;
    out[at] = { ...out[at], secret: false };
    taken.add(at);
  }
  return out;
}

/**
 * The title is readable on the server: a code the AI found among the facts is taken out of it
 * (Prüfrunde 2, C1b). It stays locked in the facts. Also catches it written with other spacing.
 */
export function titleWithoutCodes(title: string, facts: Fact[]): string {
  return cutTitle(title, secretFactParts(facts));
}

/** How each secret fact is found (for secretPlaces); `n` = its place in the list. */
export function secretFactParts(facts: Fact[]): { n: number; re: RegExp }[] {
  const parts: { n: number; re: RegExp }[] = [];
  facts.forEach((fact, i) => {
    const pattern = isSecretFact(fact) ? valuePattern(fact.value) : null;
    if (pattern) parts.push({ n: i + 1, re: pattern });
  });
  return parts;
}

/**
 * The title with every place of the parts cut out at once: all are searched in the title as it was, so taking
 * one out never leaves the rest of another standing (Prüfrunde 9).
 */
export function cutTitle(title: string, parts: readonly { n: number; re: RegExp }[]): string {
  const places = parts.length ? secretPlaces(title, parts) : [];
  if (!places.length) return title;
  let out = "";
  let from = 0;
  for (const place of places) {
    out += title.slice(from, place.start) + " ";
    from = place.end;
  }
  return tidyTitle(out + title.slice(from));
}

/** A title after cutting: no double spaces, no lone signs at the ends, never empty. */
export function tidyTitle(title: string): string {
  return title.replace(/\s+/g, " ").replace(/\s+([,.;:)])/g, "$1").replace(/\(\s*\)/g, "").replace(/^[\s:,;-]+|[\s:,;-]+$/g, "").trim() || "Neuer Brief";
}

/**
 * Finds a secret value in a text, also written with other spaces or dashes ("1234 5678" = "1234-5678"), but only
 * whole: PIN 1234 must not cut "12345" apart. null for values under 3 characters (they would hit everywhere).
 * Only the letters and digits count: between two of them anything else may stand, in any number ("12 / 345",
 * a blank line, digits in table cells, "kR7--mQ2x", "https://", "PIN: 8842"). Blacking out a little too much
 * is the price (Prüfrunde 8 and 9).
 */
export function valuePattern(value: string): RegExp | null {
  const chars = [...value.replace(/[^\p{L}\p{N}]/gu, "")];
  if (chars.length < 3) return null;
  const body = chars.join("[^\\p{L}\\p{N}]*");
  // A digit may follow a letter directly ("PIN4826", Prüfrunde 3, A6); a letter edge needs a non-letter.
  const before = /\p{N}/u.test(chars[0]) ? "(?<!\\p{N})" : "(?<![\\p{L}\\p{N}])";
  const after = /\p{N}/u.test(chars[chars.length - 1]) ? "(?!\\p{N})" : "(?![\\p{L}\\p{N}])";
  return new RegExp(`${before}${body}${after}`, "giu");
}

/**
 * Every place where one of the patterns stands in `text`, each pattern searched on its own (one pattern never
 * hides another); places that overlap become one, with the number of the first (Prüfrunde 8). Sorted, no overlaps.
 */
export function secretPlaces(text: string, parts: readonly { n: number; re: RegExp }[]): { start: number; end: number; n: number }[] {
  const hits: { start: number; end: number; n: number }[] = [];
  for (const part of parts) {
    for (const m of text.matchAll(part.re)) if (m[0]) hits.push({ start: m.index, end: m.index + m[0].length, n: part.n });
  }
  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: { start: number; end: number; n: number }[] = [];
  for (const hit of hits) {
    const last = out[out.length - 1];
    if (last && hit.start < last.end) last.end = Math.max(last.end, hit.end);
    else out.push({ ...hit });
  }
  return out;
}

/** A value the AI could not read because a box covers it ("[geschwärzt]", also without brackets or as ███). */
const isBlackedOut = (value: string) => /^(\[?\s*geschw(ä|ae)rzt\s*\]?|[█▇■\s]+)$/iu.test(value);

/** Turns the raw AI answer into the letter's fields. */
export function fromAi(raw: Record<string, unknown>): { pub: LetterPublic; meta: Omit<LetterMeta, "ai_model" | "ai_meta" | "read_pages" | "ai_skipped" | "fingerprint" | "hidden_pages" | "open_attachments" | "page_names" | "confidential" | "redactions" | "redacted_text"> } {
  // All facts the AI gave, before doubles are dropped and the list is cut to 8: every code among them
  // leaves the title (Prüfrunde 3, A6).
  const given: Fact[] = (Array.isArray(raw?.facts) ? (raw.facts as { label?: unknown; value?: unknown }[]) : [])
    .map((f) => ({ label: str(f?.label, 200) || "Angabe", value: str(f?.value, 500) }))
    .filter((f) => f.value);
  const facts: Fact[] = [];
  for (const f of given) {
    // Blacked out (Schwärzen, Schritt 4): the fact stays without value, secret, for the owner to fill in.
    if (isBlackedOut(f.value)) {
      if (facts.length < 8) facts.push({ label: f.label, value: "", secret: true });
      continue;
    }
    const same = facts.find((x) => secretKey(x.value) === secretKey(f.value));
    if (same) {
      // The same value twice: a secret label wins, so a PIN never stays a "Kundennummer".
      if (CODE_LABEL.test(f.label) && !CODE_LABEL.test(same.label)) same.label = f.label;
      continue;
    }
    if (facts.length < 8) facts.push({ ...f });
  }
  const kindRaw = String(raw?.deadline_kind ?? "");
  const kind = DEADLINE_KINDS.indexOf(kindRaw) > 0 ? (kindRaw as LetterMeta["deadline_kind"]) : "";
  const deadlineRaw = str(raw?.deadline, 100);
  const deadline = normDate(deadlineRaw);
  const keywords = (Array.isArray(raw?.keywords) ? (raw.keywords as unknown[]) : [])
    .map((k) => str(k, 60))
    .filter((k) => k)
    .slice(0, 12)
    .join(", ");
  const folder = String(raw?.folder ?? "");

  return {
    pub: { title: titleWithoutCodes(str(raw?.title, 300) || "Neuer Brief", given), deadline },
    meta: {
      sender: str(raw?.sender, 300),
      doc_date: normDate(raw?.document_date),
      folder: FOLDER_KEYS.includes(folder) ? folder : "other",
      folder_manual: false,
      facts,
      has_codes: !!raw?.has_codes,
      contract_ended: raw?.contract_ended === true,
      deadline_kind: deadline ? kind : "",
      summary: str(raw?.summary, 2000),
      keywords,
      full_text: str(raw?.full_text, 200000),
      // "" = no deadline in the letter; something that is no real date = check by hand
      deadline_unclear: deadlineRaw && !deadline ? asGerman(deadlineRaw) : "",
      own_folders: [], // set by ai.ts, which knows the folder names
    },
  };
}

// Filler words of a typed question; they would match almost every letter.
const STOP_WORDS = new Set((
  "der die das den dem des ein eine einen einem einer eines und oder ist sind war waren wird werden hat habe haben " +
  "ich du er sie es wir ihr mein meine meinen meinem meiner dein deine mich mir dich dir sich zu zum zur im in am an " +
  "auf aus bei mit von vom für fur über ueber um bis wie was wer wo wann warum wieso welche welcher welches wieviel " +
  "viel kann kannst muss musst soll noch schon nicht kein keine auch nur denn dass da so ja nein"
).split(" "));

/** Words that count for the search: filler words are skipped as long as something else is left. */
export function searchWords(query: string): string[] {
  const words = query.toLocaleLowerCase("de-DE").split(/[^\p{L}\p{N}@.+-]+/u).map((w) => w.replace(/^[.+-]+|[.+-]+$/g, "")).filter(Boolean);
  const meaningful = words.filter((w) => !STOP_WORDS.has(w));
  return meaningful.length ? meaningful : words;
}

/**
 * Search on the device: every word must appear in the letter. Short words (up to 4 letters) only
 * count at the start of a word ("test" finds "Testament", not "spätestens"); longer ones anywhere,
 * so "vertrag" still finds "Handyvertrag".
 */
export function matches(pub: LetterPublic, meta: LetterMeta, query: string): boolean {
  const hay = [pub.title, meta.sender, meta.summary, meta.keywords, meta.full_text, ...meta.facts.map((f) => `${f.label} ${f.value}`)]
    .join("\n")
    .toLocaleLowerCase("de-DE");
  const words = searchWords(query);
  return words.length > 0 && words.every((word) => {
    if (word.length > 4) return hay.includes(word);
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}`, "u").test(hay);
  });
}
