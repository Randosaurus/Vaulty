// Schwärzen, Schritt 5: secret passages of a mail text. The owner marks them on the marking screen; they are kept
// as the text itself (locked in the letter), not as a place, so they are found again wherever they stand: in the
// mail text, the subject and every later copy. Before the AI reads, each becomes "[geschwärzt 1]", "[geschwärzt 2]",
// ...; a fact the AI gives with such a marker gets the real text back on the device and is secret.
// Pure module (no DOM): also runs in Node for tests.

import { cutTitle, secretFactParts, secretPlaces, tidyTitle, valuePattern, type Fact } from "./letter.ts";

/** Shorter marks would hit everywhere (and a secret is never that short). */
export const MIN_REDACTED_TEXT = 3;
export const MAX_REDACTED_TEXT = 500;
export const MAX_REDACTED_TEXTS = 50;

/** The stored list as it may be used: texts of 3 to 500 characters, each once, at most 50. */
export function cleanRedactedTexts(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const text = item.trim();
    if (text.length < MIN_REDACTED_TEXT || text.length > MAX_REDACTED_TEXT || out.includes(text)) continue;
    out.push(text);
    if (out.length >= MAX_REDACTED_TEXTS) break;
  }
  return out;
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Where the secrets stand in `text`: the text exactly as marked (also inside a word, case ignored), and the same
 * value written with other spaces, dashes, dots or slashes (valuePattern). `n` = number of the secret (1 = first).
 * Two marked passages that overlap are blacked out together, never one of them only in part (Prüfrunde 8).
 */
export function secretRanges(text: string, secrets: readonly string[]): { start: number; end: number; n: number }[] {
  const parts = passageParts(secrets);
  if (!parts.length || !text) return [];
  return secretPlaces(text, parts);
}

function passageParts(secrets: readonly string[]): { n: number; re: RegExp }[] {
  const parts: { n: number; re: RegExp }[] = [];
  secrets.forEach((secret, i) => {
    if (secret.trim().length < MIN_REDACTED_TEXT) return;
    parts.push({ n: i + 1, re: new RegExp(escape(secret.trim()), "giu") });
    const pattern = valuePattern(secret);
    if (pattern) parts.push({ n: i + 1, re: pattern });
  });
  return parts;
}

/** The text as the AI gets it: every secret replaced by its marker. */
export function blackOutText(text: string, secrets: readonly string[]): string {
  let out = "";
  let from = 0;
  for (const r of secretRanges(text, secrets)) {
    out += text.slice(from, r.start) + `[geschwärzt ${r.n}]`;
    from = r.end;
  }
  return out + text.slice(from);
}

const MARKER = /\[\s*geschw(?:ä|ae)rzt\s+(\d+)\s*\]/giu;

/**
 * The title without the marked passages and without any marker: the server sees the title, so like a secret fact
 * (Schritt 4) a marked passage never stays in it, e.g. a code in the subject of an imported mail.
 */
export function titleWithoutPassages(title: string, secrets: readonly string[]): string {
  return titleWithoutSecrets(title, [], secrets);
}

/**
 * The title without secret facts and marked passages, all searched in the title as it was and cut out at once:
 * one filter after the other could leave the rest of a passage standing once a fact inside it was gone (Prüfrunde 9).
 */
export function titleWithoutSecrets(title: string, facts: Fact[], passages: readonly string[]): string {
  const out = cutTitle(title, [...secretFactParts(facts), ...passageParts(passages)])
    .replace(MARKER, " ").replace(/\[\s*geschw(?:ä|ae)rzt\s*\]/giu, " ");
  return out === title ? title : tidyTitle(out);
}

/** Facts the AI gave with markers get the real text back and become secret (a marker without its text stays). */
export function restoreBlackedFacts(facts: Fact[], secrets: readonly string[]): Fact[] {
  return facts.map((fact) => {
    if (!new RegExp(MARKER.source, "iu").test(fact.value)) return fact;
    const value = fact.value.replace(MARKER, (whole, n: string) => secrets[Number(n) - 1] ?? whole);
    return { label: fact.label, value, secret: true };
  });
}
