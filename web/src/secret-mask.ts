// Secret facts never leave the device with "Vaulty fragen" (Schwärzen, Schritt 4): before a question goes out,
// every secret value becomes a placeholder like "⟦Geheim 1⟧", in the question and in everything sent about the
// letters; in the answer the device puts the values back. Pure module (no DOM): also runs in Node for tests.

import { BLACKED_OUT, isSecretFact, secretPlaces, valuePattern, type Fact, type LetterMeta, type LetterPublic } from "./letter.ts";

const PLACEHOLDER = /⟦\s*Geheim\s*(\d+)\s*⟧/gu;
const placeholder = (n: number) => `⟦Geheim ${n}⟧`;

export interface SecretMask {
  /** The text with every secret value replaced by its placeholder. */
  text(value: string): string;
  /** A letter as it may be sent: secret fact values as placeholders, the same values hidden in all other fields. */
  letter(pub: LetterPublic, meta: LetterMeta): { pub: LetterPublic; meta: LetterMeta };
  /** The AI's text with the placeholders turned back into the values (unknown numbers stay as they are). */
  restore(value: string): string;
}

/**
 * Placeholders made from the secret facts of all given letters and the passages blacked out in their mail texts
 * (`passages`, Schritt 5). Every spelling gets its own number and comes back exactly as it stood (Prüfrunde 10):
 * a PIN 4826 also hides an amount "48,26", and the answer must show "48,26 €", not "4826 €".
 */
export function secretMask(factLists: Fact[][], passages: readonly string[] = []): SecretMask {
  const values: string[] = []; // index + 1 = number of the placeholder
  const bySpelling = new Map<string, number>();
  const numberOf = (spelling: string) => {
    const s = spelling.trim();
    let n = bySpelling.get(s);
    if (!n) {
      values.push(s);
      n = values.length;
      bySpelling.set(s, n);
    }
    return n;
  };
  const parts: { n: number; re: RegExp }[] = []; // n unused: the number comes from the text found
  const add = (value: string) => {
    numberOf(value);
    const pattern = valuePattern(value);
    if (pattern) parts.push({ n: 0, re: pattern });
  };
  for (const fact of factLists.flat()) if (isSecretFact(fact) && fact.value.trim()) add(fact.value);
  // A blacked-out passage is found exactly as marked too, even inside a word, as when the letter is read
  // (text-redact.ts); a fact value only whole, so a PIN 4826 leaves "48261" alone.
  for (const passage of passages) {
    if (passage.trim().length < 3) continue;
    add(passage);
    parts.push({ n: 0, re: new RegExp(passage.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu") });
  }

  // Each value searched on its own, overlapping places become one placeholder: one never leaves part of another.
  const text = (value: string) => {
    if (!parts.length || !value) return value;
    let out = "";
    let from = 0;
    for (const r of secretPlaces(value, parts)) {
      out += value.slice(from, r.start) + placeholder(numberOf(value.slice(r.start, r.end)));
      from = r.end;
    }
    return out + value.slice(from);
  };

  const factValue = (fact: Fact): string => {
    if (!isSecretFact(fact)) return text(fact.value);
    if (!fact.value.trim()) return BLACKED_OUT;
    // a value of 1-2 characters has no pattern; as a fact it is still hidden
    return placeholder(numberOf(fact.value));
  };

  return {
    text,
    letter: (pub, meta) => ({
      pub: { ...pub, title: text(pub.title) },
      meta: {
        ...meta,
        sender: text(meta.sender),
        summary: text(meta.summary),
        keywords: text(meta.keywords),
        full_text: text(meta.full_text),
        deadline_unclear: text(meta.deadline_unclear),
        facts: meta.facts.map((f) => ({ label: text(f.label), value: factValue(f) })),
      },
    }),
    restore: (value) => value.replace(PLACEHOLDER, (whole, n: string) => values[Number(n) - 1] ?? whole),
  };
}

/** Placeholders without numbers: a letter's meaning fingerprint stays the same when other secrets come or go. */
export const withoutNumbers = (line: string) => line.replace(PLACEHOLDER, "⟦Geheim⟧");
