// "Frag den Safe": the device picks the right letters with the AI, then asks it the question.
// Letters are opened on this device and go straight to OpenAI, never through our server.

import { chatJson, costOf, embed, EMBED_DIMENSIONS, EMBED_MODEL, getApiKey, NoAiKeyError } from "./ai";
import { isConfidential, saveLetter, type Letter } from "./letters";
import {
  ANSWER_SCHEMA, SELECT_SCHEMA, MAX_SOURCES, PRESELECT_ABOVE, answerPrompt, cleanAnswer, cleanRefs, indexLine, letterDetail,
  letterIndex, lineHash, mostSimilar, newMark, packVector, selectPrompt, sendableLetter, toAskLetters, unpackVector, withSameSender, type AskLetter,
} from "./question";
import { secretMask, withoutNumbers } from "./secret-mask";
import * as session from "./session";

export interface AskResult {
  answer: string;
  /** Record ids of the letters the answer relies on, in the AI's order. */
  sources: string[];
  /** Record ids of all letters the AI read for the answer. */
  checked: string[];
  costUsd: number;
}

/** With this few letters the AI reads all of them directly (one request instead of two). */
const SMALL_ARCHIVE = 5;

/**
 * Above PRESELECT_ABOVE letters: the letters whose meaning is closest to the question (Prüfrunde 2, B6).
 * Fingerprints that are missing or were made from an older line are made now, together with the
 * question's in one request, and then stored locked in their letters (in the background).
 */
async function preselect(key: string, question: string, all: AskLetter[], letters: Letter[]): Promise<{ chosen: AskLetter[]; costUsd: number }> {
  // without the numbers of the placeholders: they change when another letter gets a secret
  const lines = all.map((l) => withoutNumbers(indexLine(l)));
  const hashes = await Promise.all(lines.map(lineHash));
  const vectors = all.map((l, i) => {
    const fp = l.meta.fingerprint;
    return fp && fp.model === EMBED_MODEL && fp.text === hashes[i] ? unpackVector(fp.vec, EMBED_DIMENSIONS) : null;
  });
  const missing = vectors.flatMap((v, i) => (v ? [] : [i]));
  const { vectors: made, costUsd } = await embed(key, [question, ...missing.map((i) => lines[i])]);
  missing.forEach((i, n) => (vectors[i] = made[n + 1]));
  void storeFingerprints(missing.map((i, n) => ({ letter: letters[i], fingerprint: { model: EMBED_MODEL, text: hashes[i], vec: packVector(made[n + 1]) } })));
  const chosen = mostSimilar(made[0], all.map((letter, i) => ({ letter, vector: vectors[i]! })));
  return { chosen: chosen.sort((a, b) => a.ref - b.ref), costUsd };
}

/** One letter after the other; a letter changed elsewhere in between simply gets its fingerprint next time. */
async function storeFingerprints(items: { letter: Letter; fingerprint: NonNullable<Letter["meta"]["fingerprint"]> }[]): Promise<void> {
  const key = session.getDataKey();
  for (const { letter, fingerprint } of items) {
    if (!session.isUnlocked() || session.getDataKey() !== key) return;
    await saveLetter(letter, letter.pub, { ...letter.meta, fingerprint }).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 100)); // stays far below the server's request brake
  }
}

function today(): string {
  return new Date().toLocaleDateString("de-DE", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });
}

export async function askSafe(question: string, letters: Letter[]): Promise<AskResult> {
  const key = await getApiKey();
  if (!key) throw new NoAiKeyError();
  const readable = letters.filter((l) => !l.broken && !l.metaBroken);
  // Secret values never go out (Schwärzen, Schritt 4): placeholders in the question and the letters, back in the answer.
  const mask = secretMask(readable.map((l) => l.meta.facts), readable.flatMap((l) => l.meta.redacted_text));
  question = mask.text(question);
  // A confidential letter not (yet) read blacked out gives no title and no content, only sender, date and folder.
  const sendable = (l: Letter) => sendableLetter(l.pub, l.meta, isConfidential(l) && l.record.ai_status !== "done");
  const all = toAskLetters(readable.map((l) => {
    const { pub, meta } = sendable(l);
    return { id: l.record.id, ...mask.letter(pub, meta), created: l.record.created };
  }));
  if (!all.length) return { answer: "Im Tresor liegen noch keine lesbaren Briefe.", sources: [], checked: [], costUsd: 0 };
  const date = today();
  let cost = 0;

  let chosen: AskLetter[] = all;
  if (all.length > SMALL_ARCHIVE) {
    let offered = all;
    if (all.length > PRESELECT_ABOVE) {
      try {
        const pre = await preselect(key, question, all, readable);
        offered = pre.chosen;
        cost += pre.costUsd;
      } catch (err) {
        // Without fingerprints the AI gets every line, as before: slower, but the question still works.
        console.warn("Vorauswahl per Fingerabdruck ging nicht:", err);
      }
    }
    const pick = await chatJson(key, [
      { role: "system", content: selectPrompt(date) },
      { role: "user", content: `Frage: ${question}\n\nBriefe:\n${letterIndex(offered)}` },
    ], "tresor_select", SELECT_SCHEMA);
    cost += costOf(pick.usage);
    const refs = cleanRefs(pick.raw.refs, new Set(offered.map((l) => l.ref)), MAX_SOURCES);
    chosen = withSameSender(refs.map((ref) => all[ref - 1]), all);
    if (!chosen.length) {
      // Only the letters picked as fitting were looked at, not every word of every letter (Prüfrunde 3, B2).
      return { answer: "In den passenden Briefen habe ich dazu nichts gefunden.", sources: [], checked: [], costUsd: cost };
    }
  }

  const mark = newMark();
  const reply = await chatJson(key, [
    { role: "system", content: answerPrompt(date, mark) },
    { role: "user", content: `Frage: ${question}\n\n${chosen.map((letter) => letterDetail(letter, mark)).join("\n\n")}` },
  ], "tresor_answer", ANSWER_SCHEMA);
  cost += costOf(reply.usage);
  const { answer, sources } = cleanAnswer(reply.raw, new Set(chosen.map((l) => l.ref)));
  return { answer: mask.restore(answer), sources: sources.map((ref) => all[ref - 1].id), checked: chosen.map((l) => l.id), costUsd: cost };
}
