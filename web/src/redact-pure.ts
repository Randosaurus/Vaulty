// Schwärzen (NEXTSTEPS 1, 14.12.2026): the black boxes the owner drew on a letter marked "streng vertraulich".
// They are kept locked in the letter's meta; the letter itself stays the original. Whenever the AI reads such a
// letter, every page goes to it as a picture with the boxes burned in (redact.ts), never as the file itself.
// Pure module (no DOM): also runs in Node for tests.
//
// A box names its page as "<stored>:<part>:<n>": <stored> is the position of the stored file in the letter (it never
// changes, pages are only added at the end), <part> the part that file opens into (0 for a photo or PDF; for a mail 0
// is its text and 1, 2, … its attachments), <n> the page inside that part, counted from 1 (a photo has only page 1).
// x, y, w, h are fractions of the page as shown (0 = left/top edge, 1 = right/bottom edge), so a box fits the page
// at any size it is drawn.

export interface Redaction {
  page: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** At most this many boxes are kept (far more than a letter ever needs). */
const MAX_BOXES = 2000;
const PAGE = /^\d{1,4}:\d{1,3}:\d{1,4}$/;

export const redactionPage = (stored: number, part: number, n: number): string => `${stored}:${part}:${n}`;

const fraction = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : null);

/**
 * A stored list of boxes as it may come from an older meta: only boxes with a well-formed page and numbers, kept
 * inside the page. A box that does not cover anything (no width or height) is left out.
 */
export function cleanRedactions(value: unknown): Redaction[] {
  if (!Array.isArray(value)) return [];
  const out: Redaction[] = [];
  for (const item of value) {
    if (out.length >= MAX_BOXES) break;
    const b = item as Partial<Record<keyof Redaction, unknown>> | null;
    if (!b || typeof b.page !== "string" || !PAGE.test(b.page)) continue;
    const x = fraction(b.x), y = fraction(b.y), w = fraction(b.w), h = fraction(b.h);
    if (x === null || y === null || w === null || h === null) continue;
    const box = { page: b.page, x, y, w: Math.min(w, 1 - x), h: Math.min(h, 1 - y) };
    if (box.w > 0 && box.h > 0) out.push(box);
  }
  return out;
}

/**
 * A PDF no device can open: it needs a password, or it is no PDF at all (pdf.js says so the same everywhere). Such a
 * file is left out of marking and reading, the rest of the letter is not held back by it (Prüfrunde 8). Any other
 * failure (time, memory) may be this device only: then nothing is sent, as before. A lock pdf.js does not know (a
 * certificate instead of a password) is a property of the file too, the same on every device (Prüfrunde 9), and
 * so is a lock with an impossible key length (Prüfrunde 10).
 */
export function isUnopenablePdf(err: unknown): boolean {
  const e = err as { name?: unknown; message?: unknown } | null;
  return e?.name === "PasswordException" || e?.name === "InvalidPDFException" ||
    (e?.name === "UnknownErrorException" && /^(unknown encryption method|unsupported encryption algorithm|invalid key length)$/.test(String(e.message)));
}

const boxKey = (b: Redaction) => `${b.page}|${b.x}|${b.y}|${b.w}|${b.h}`;

/** The same boxes, in the same order (what a letter had when the marking screen opened, and what it has now). */
export function sameRedactions(a: readonly Redaction[], b: readonly Redaction[]): boolean {
  return a.length === b.length && a.every((box, i) => boxKey(box) === boxKey(b[i]));
}

/**
 * Own boxes plus those saved on another device meanwhile (Prüfrunde 8): "Fertig" never drops a box saved elsewhere.
 * An extra box only blacks out more, and it is shown before anything is read.
 */
export function joinRedactions(mine: readonly Redaction[], others: readonly Redaction[]): Redaction[] {
  const have = new Set(mine.map(boxKey));
  return cleanRedactions([...mine, ...others.filter((b) => !have.has(boxKey(b)))]);
}

/** The boxes on one page. */
export function boxesOn(list: readonly Redaction[], page: string): Redaction[] {
  return list.filter((b) => b.page === page);
}

export type Corner = "nw" | "ne" | "sw" | "se";
type Spot = { x: number; y: number };
const inside = (v: number) => Math.min(1, Math.max(0, v));

/** The box spanned by two points (fractions of the page), whichever way it was drawn, kept on the page. */
export function boxBetween(page: string, a: Spot, b: Spot): Redaction {
  const x0 = inside(Math.min(a.x, b.x)), x1 = inside(Math.max(a.x, b.x));
  const y0 = inside(Math.min(a.y, b.y)), y1 = inside(Math.max(a.y, b.y));
  return { page, x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The box with one corner pulled to `to`; the opposite corner stays where it is. */
export function pullCorner(box: Redaction, corner: Corner, to: Spot): Redaction {
  const fixed = { x: corner.endsWith("w") ? box.x + box.w : box.x, y: corner.startsWith("n") ? box.y + box.h : box.y };
  return boxBetween(box.page, fixed, to);
}

/** The box moved by dx, dy (fractions), stopped at the edges of the page. */
export function moveBox(box: Redaction, dx: number, dy: number): Redaction {
  return { ...box, x: Math.min(1 - box.w, Math.max(0, box.x + dx)), y: Math.min(1 - box.h, Math.max(0, box.y + dy)) };
}

/** Extra pixels around every box when it is burned in: an edge of a letter must never peek out. */
export const BOX_PADDING = 3;

/**
 * Where a box lies on a picture of `width` × `height` pixels: rounded outward and widened by `pad`, never smaller
 * than the box, cut at the edges of the picture.
 */
export function boxPixels(box: Redaction, width: number, height: number, pad = BOX_PADDING): { x: number; y: number; w: number; h: number } {
  const x0 = Math.max(0, Math.floor(box.x * width) - pad);
  const y0 = Math.max(0, Math.floor(box.y * height) - pad);
  const x1 = Math.min(width, Math.ceil((box.x + box.w) * width) + pad);
  const y1 = Math.min(height, Math.ceil((box.y + box.h) * height) + pad);
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

/**
 * Told to the AI with every letter marked "streng vertraulich" (after the app's own rules): what it cannot see, it
 * must not make up.
 */
export const REDACTED_PROMPT =
  "Parts of these pages are covered by solid black boxes. The owner blacked out secrets there (for example a PIN, " +
  "a password or an access code). Never guess, reconstruct or complete what is under a box, not even partly. " +
  "In full_text write [geschwärzt] where a box covers text. Do not mention the boxes in the title or the summary. " +
  "When a box covers the value of something worth listing in facts (for example the PIN after the word \"PIN:\"), still " +
  "list it there with its label and the value [geschwärzt], so the owner can fill it in. " +
  "In an email text, secrets are replaced by numbered markers like [geschwärzt 1]. When such a secret is worth listing " +
  "in facts, give its marker exactly as written as the value (the owner's device puts the secret back). Never put a " +
  "marker into the title.";
