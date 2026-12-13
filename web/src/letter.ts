// What a letter contains besides its pages, and how an AI answer becomes these fields.
// Pure module (no DOM): also runs in Node for tests.
// The cleanup rules are the same as the former server code (pb_hooks/lib/reader.js toFields).

export interface Fact {
  label: string;
  value: string;
}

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

/**
 * The title is readable on the server: a code the AI found among the facts is taken out of it
 * (Prüfrunde 2, C1b). It stays locked in the facts. Also catches it written with other spacing.
 */
export function titleWithoutCodes(title: string, facts: Fact[]): string {
  let out = title;
  for (const fact of facts) {
    if (!CODE_LABEL.test(fact.label)) continue;
    const chars = [...fact.value.replace(/[\s-]/g, "")];
    if (chars.length < 3) continue;
    // whole value only: PIN 1234 must not cut "12345" apart
    const body = chars.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s-]?");
    // A digit may follow a letter directly ("PIN4826", Prüfrunde 3, A6); a letter edge needs a non-letter.
    const before = /\p{N}/u.test(chars[0]) ? "(?<!\\p{N})" : "(?<![\\p{L}\\p{N}])";
    const after = /\p{N}/u.test(chars[chars.length - 1]) ? "(?!\\p{N})" : "(?![\\p{L}\\p{N}])";
    const pattern = new RegExp(`${before}${body}${after}`, "giu");
    out = out.replace(pattern, " ");
  }
  if (out === title) return title;
  return out.replace(/\s+/g, " ").replace(/\s+([,.;:)])/g, "$1").replace(/\(\s*\)/g, "").replace(/^[\s:,;-]+|[\s:,;-]+$/g, "").trim() || "Neuer Brief";
}

/** Turns the raw AI answer into the letter's fields. */
export function fromAi(raw: Record<string, unknown>): { pub: LetterPublic; meta: Omit<LetterMeta, "ai_model" | "ai_meta" | "read_pages" | "ai_skipped" | "fingerprint" | "hidden_pages" | "open_attachments" | "page_names"> } {
  // All facts the AI gave, before doubles are dropped and the list is cut to 8: every code among them
  // leaves the title (Prüfrunde 3, A6).
  const given: Fact[] = (Array.isArray(raw?.facts) ? (raw.facts as { label?: unknown; value?: unknown }[]) : [])
    .map((f) => ({ label: str(f?.label, 200) || "Angabe", value: str(f?.value, 500) }))
    .filter((f) => f.value);
  const facts: Fact[] = [];
  for (const f of given) {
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
