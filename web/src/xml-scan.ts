// A small XML reader for the Excel files (xlsx-read.ts): one pass from start to end, never back.
// Every step moves forward, so even a file full of "<c <c <c" costs time in proportion to its size
// (Prüfrunde 5: the earlier regular expressions took quadratic time on exactly that).
// Pure module (no DOM): also runs in Node for tests and in the office worker.

export type XmlToken =
  | { kind: "open"; name: string; attrs: Map<string, string>; selfClosing: boolean }
  | { kind: "close"; name: string }
  | { kind: "text"; text: string };

/** The name without a namespace prefix ("x:c" → "c"). */
export const localName = (name: string) => name.slice(name.indexOf(":") + 1);

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Resolves &amp; &lt; &#38; &#x26; and friends; anything unknown stays as written. */
export function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-z]{2,4});/g, (whole, ref: string) => {
    if (ref[0] !== "#") return ENTITIES[ref] ?? whole;
    const code = ref[1] === "x" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

const isSpace = (c: number) => c === 32 || c === 9 || c === 10 || c === 13;

/** The attributes inside a start tag (the part after the name), read in one pass. Bad parts are skipped. */
function readAttrs(s: string, from: number, to: number): Map<string, string> {
  const attrs = new Map<string, string>();
  let i = from;
  while (i < to) {
    while (i < to && isSpace(s.charCodeAt(i))) i++;
    const nameStart = i;
    while (i < to && !isSpace(s.charCodeAt(i)) && s[i] !== "=") i++;
    const name = s.slice(nameStart, i);
    while (i < to && isSpace(s.charCodeAt(i))) i++;
    if (s[i] !== "=") { i++; continue; }
    i++;
    while (i < to && isSpace(s.charCodeAt(i))) i++;
    const quote = s[i];
    if (quote !== '"' && quote !== "'") { i++; continue; }
    const end = s.indexOf(quote, i + 1);
    if (end < 0 || end > to) break;
    if (name && !attrs.has(name)) attrs.set(name, decodeEntities(s.slice(i + 1, end)));
    i = end + 1;
  }
  return attrs;
}

/** Index of the ">" that ends the tag starting at `from`, skipping ">" inside quoted values; -1 if none. */
function tagEnd(s: string, from: number): number {
  let quote = "";
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (quote) { if (c === quote) quote = ""; }
    else if (c === '"' || c === "'") quote = c;
    else if (c === ">") return i;
  }
  return -1;
}

/**
 * All tags and texts of an XML document in order. Comments, declarations and processing instructions are
 * skipped, CDATA counts as text. A document that breaks off in the middle ends there.
 */
export function* scanXml(s: string): Generator<XmlToken> {
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf("<", i);
    if (lt < 0) {
      yield { kind: "text", text: decodeEntities(s.slice(i)) };
      return;
    }
    if (lt > i) yield { kind: "text", text: decodeEntities(s.slice(i, lt)) };
    if (s.startsWith("<!--", lt)) {
      const end = s.indexOf("-->", lt + 4);
      if (end < 0) return;
      i = end + 3;
      continue;
    }
    if (s.startsWith("<![CDATA[", lt)) {
      const end = s.indexOf("]]>", lt + 9);
      if (end < 0) return;
      yield { kind: "text", text: s.slice(lt + 9, end) };
      i = end + 3;
      continue;
    }
    const end = tagEnd(s, lt + 1);
    if (end < 0) return;
    i = end + 1;
    const first = s[lt + 1];
    if (first === "?" || first === "!") continue;
    if (first === "/") {
      yield { kind: "close", name: s.slice(lt + 2, end).trim() };
      continue;
    }
    const selfClosing = s[end - 1] === "/";
    const last = selfClosing ? end - 1 : end;
    let nameEnd = lt + 1;
    while (nameEnd < last && !isSpace(s.charCodeAt(nameEnd))) nameEnd++;
    const name = s.slice(lt + 1, nameEnd);
    if (!name) continue;
    yield { kind: "open", name, attrs: readAttrs(s, nameEnd, last), selfClosing };
  }
}
