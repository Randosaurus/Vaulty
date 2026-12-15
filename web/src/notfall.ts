// Notfallmappe: suggestions from letters and the mail text. Pure module (no DOM): also runs in Node for tests.
// Since 08.12.2026 the owner keeps the list of contracts, insurances and banks by hand (ENTSCHEIDUNGEN.md,
// "Notfall"); the server writes the mail text from those entries. The device only suggests entries from the
// opened letters, with what is needed to cancel or report something: sender, contract and customer numbers,
// or bank names and customer numbers. Bank details still identify a cancellation locally, but are never suggested.

import { SECRET_WORDS, secretKey, type Fact } from "./letter.ts";
import bankDetails from "../../pb_hooks/lib/notfall-bank-details.json" with { type: "json" };

export interface ListInput {
  id: string;
  folder: string;
  sender: string;
  title: string;
  facts: Fact[];
  trashed: boolean;
  docDate: string;
  created: string;
  contractEnded: boolean;
}

/** Labels of facts that may go into the list ... */
const NUMBER_LABEL = /(vertrag|kunden|versicherungs|versicherten|police|mitglied|konto|iban|bic|referenz|vorgang|zähler|zaehler|rufnummer|nummer|nr\.?(\s|$))/i;
/** ... unless they look like a secret or an amount. */
const SECRET_LABEL = new RegExp(
  String.raw`(${SECRET_WORDS}|login|benutzer|user|betrag|summe|euro|preis|kosten|beitrag|rate\b|gebühr|gebuehr|saldo|stand)`, "iu");
const DATE_LABEL = /(datum|termin|frist|laufzeit|vertragsbeginn|vertragsende|endete\s+am)/i;
const DATE_VALUE = /^(?:am\s+)?(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[.\/-]\d{1,2}[.\/-]\d{2,4}|\d{1,2}\.?\s+(?:januar|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember)\s+\d{4})(?:\s|T\d|$)/i;
const BANK_LABEL = new RegExp(bankDetails.label, "i");
const IBAN = new RegExp(bankDetails.iban, "i");

export function isNumberFact(f: Fact): boolean {
  return f.secret !== true && NUMBER_LABEL.test(f.label) && !SECRET_LABEL.test(f.label) && !DATE_LABEL.test(f.label)
    && f.value.length <= 60 && !/[€$]/.test(f.value) && !DATE_VALUE.test(f.value.trim());
}

function containsBankDetails(value: string): boolean {
  return BANK_LABEL.test(value) || IBAN.test(value);
}

/**
 * Only these numbers go into the list (allowlist, Prüfrunde 2 A12): what is needed to cancel or report.
 * The label only has to contain one of them ("Kundennummer Strom" counts too); the list always shows the
 * app's own fixed label, never the AI's text, so nothing written next to it can slip in (Prüfrunde 3, A6).
 * First match wins: "Vertragskonto" before "Vertragsnr.".
 */
const LIST_KINDS: [RegExp, string][] = [
  [/vertragskonto/, "Vertragskonto"],
  [/vertrags?(nummer|nr|id)/, "Vertragsnr."],
  [/kunden?(nummer|nr|id)/, "Kundennr."],
  [/(versicherungs(schein)?|police|policen|polizzen?)(nummer|nr|id)/, "Versicherungsnr."],
  [/versicherten(nummer|nr|id)/, "Versichertennr."],
  [/mitglieds?(nummer|nr|id)/, "Mitgliedsnr."],
  [/(zähler|zaehler)(nummer|nr|id)/, "Zählernr."],
  [/ruf(nummer|nr)/, "Rufnr."],
  [/anschluss(nummer|nr|id)/, "Anschlussnr."],
];
function listLabel(label: string): string | undefined {
  const plain = label.toLowerCase().replace(/[\s.:_/-]/g, "");
  return LIST_KINDS.find(([pattern]) => pattern.test(plain))?.[1];
}
/** The value has to look like a number or reference, not like a sentence, link or address. */
const LIST_VALUE = /^\+?[a-z0-9][a-z0-9 ./-]*$/i;
/** Numbers of the sender's hotline or staff are not the owner's agreement. */
const OTHER_PARTY = /(service|hotline|kontakt|support|telefax|fax|berater|ansprech)/i;

export function isListFact(f: Fact): boolean {
  const value = clean(f.value);
  return isNumberFact(f) && !!listLabel(f.label) && !SECRET_LABEL.test(value)
    && value.length <= 40 && LIST_VALUE.test(value) && /\d/.test(value)
    && value.split(" ").filter((part) => !/\d/.test(part)).length <= 1
    && !OTHER_PARTY.test(f.label) && !containsBankDetails(f.label) && !containsBankDetails(value);
}

const NAME_LENGTH = 80;
const LINK = /\b(?:https?:\/\/|www\.)\S*|\S+@\S+|\S+\.[a-z]{2,}\/\S*|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:de|com|net|org|eu|info|io|at|ch|biz|xyz|app|online|shop)\b\S*/gi;

/** Sender or title as it may appear in the list: no links or mail addresses, no secrets or amounts, short. */
function listName(text: string): string {
  const name = clean(text.replace(LINK, " "));
  if (!name || SECRET_LABEL.test(name) || /[€$]/.test(name) || containsBankDetails(name)) return "";
  return name.length > NAME_LENGTH ? name.slice(0, NAME_LENGTH - 1).trimEnd() + "…" : name;
}

const clean = (s: string) => s.replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim();
const numberKey = (s: string) => clean(s).replace(/\s/g, "").toLowerCase();

const AGREEMENT_NUMBER: [RegExp, string][] = [
  [/^vertrags?(nummer|nr|id)$/, "contract"],
  [/^(versicherungs|policen|polizz(en)?)(nummer|nr)$/, "policy"],
  [/^mitglieds?(nummer|nr)$/, "membership"],
  [/^konton?(nummer|nr)$/, "account"],
  [/^iban$/, "iban"],
];

const numberLabel = (label: string) => label.toLowerCase().replace(/[\s.-]/g, "");
const customerNumber = (label: string) => /^kund(en)?(nummer|nr|id)$/.test(numberLabel(label));
const agreementKind = (label: string) => AGREEMENT_NUMBER.find(([pattern]) => pattern.test(numberLabel(label)))?.[1];

function agreementNumbers(letter: ListInput) {
  const agreements = new Set<string>();
  const customers = new Set<string>();
  for (const fact of letter.facts) {
    if (!isNumberFact(fact)) continue;
    const value = numberKey(fact.value);
    if (!/^[a-z0-9][a-z0-9/-]*$/i.test(value) || !/\d/.test(value)) continue;
    if (customerNumber(fact.label)) customers.add(value);
    const kind = agreementKind(fact.label);
    if (kind) agreements.add(`${kind}:${value}`);
  }
  return { agreements: [...agreements], customers: [...customers] };
}

function letterOrder(letter: ListInput): string {
  return `${(letter.docDate || letter.created).slice(0, 10)} ${letter.created}`;
}

/** Match only within one sender and folder. Keep letters with ambiguous identifiers visible. */
function groupAgreements(letters: ListInput[]): { groups: ListInput[][]; unmatched: ListInput[] } {
  const withSender = letters.filter((letter) => clean(letter.sender));
  const numbered = withSender.map((letter) => ({ letter, ...agreementNumbers(letter) }));
  const agreementsByCustomer = new Map<string, Set<string>>();
  for (const { agreements, customers } of numbered) {
    for (const customer of customers) {
      const known = agreementsByCustomer.get(customer) ?? new Set<string>();
      for (const agreement of agreements) known.add(agreement);
      agreementsByCustomer.set(customer, known);
    }
  }

  const unmatched = letters.filter((letter) => !clean(letter.sender));
  const byAgreement = new Map<string, ListInput[]>();
  for (const { letter, agreements, customers } of numbered) {
    let candidates = agreements;
    if (agreements.length === 0 && customers.length === 1) {
      const customer = customers[0];
      const known = agreementsByCustomer.get(customer);
      candidates = known?.size ? [...known] : [`customer:${customer}`];
    }
    if (candidates.length !== 1) {
      unmatched.push(letter);
      continue;
    }
    const key = candidates[0];
    const group = byAgreement.get(key) ?? [];
    group.push(letter);
    byAgreement.set(key, group);
  }

  return { groups: [...byAgreement.values()], unmatched };
}

function latestCancellation(group: ListInput[]): ListInput | undefined {
  const latest = group.reduce((a, b) => letterOrder(a) >= letterOrder(b) ? a : b);
  // At an exact tie, keep the agreement if either letter leaves it open.
  if (latest.contractEnded !== true || group.some((l) => letterOrder(l) === letterOrder(latest) && l.contractEnded !== true)) return;
  return latest;
}

/** Find the letter that closes this agreement under the same rules as the Notfallmappe. */
export function relatedCancellation(current: ListInput, letters: ListInput[]): ListInput | undefined {
  const sender = clean(current.sender).toLowerCase();
  if (!sender || current.trashed || current.contractEnded === true) return;
  const matching = letters.filter((l) =>
    l.id !== current.id && !l.trashed && l.folder === current.folder && clean(l.sender).toLowerCase() === sender
  );
  if (!matching.some((l) => l.contractEnded === true)) return;
  const { groups } = groupAgreements([current, ...matching]);
  const group = groups.find((group) => group.includes(current));
  return group && latestCancellation(group);
}

/** Numbers as they may be suggested: allowed, not a secret of the same letters, not masked, no duplicates. */
function listNumbers(letters: ListInput[], accepts = isListFact): EntryNumber[] {
  // A value the same letter also names as a secret (PIN, code, ...) never goes in.
  // Compared without spaces, dots, slashes and dashes: a code written two ways is still the code (Prüfrunde 4).
  const secrets = new Set(letters.flatMap((letter) => letter.facts).filter((f) => f.secret === true || SECRET_LABEL.test(f.label)).map((f) => secretKey(f.value)));
  const facts = letters.flatMap((letter) => letter.facts)
    .filter((fact) => accepts(fact) && !secrets.has(secretKey(fact.value)) && !isMasked(fact.value))
    .map((fact) => ({ art: listLabel(fact.label) ?? "Vertragsnr.", wert: clean(fact.value), order: agreementKind(fact.label) ? 0 : customerNumber(fact.label) ? 1 : 2 }));
  const seen = new Set<string>();
  const out: EntryNumber[] = [];
  for (const fact of facts.sort((a, b) => a.order - b.order)) {
    const key = numberKey(fact.wert);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ art: fact.art, wert: fact.wert });
  }
  return out.slice(0, MAX_NUMBERS);
}

function agreementTitle(letters: ListInput[], name: string): string {
  const titled = letters.filter((letter) => {
    const title = listName(letter.title);
    return letter.contractEnded !== true && title && title.toLowerCase() !== name.toLowerCase();
  });
  return titled.length ? listName(titled.reduce((a, b) => letterOrder(a) <= letterOrder(b) ? a : b).title) : "";
}

// ---- Entries kept by the owner (since 08.12.2026) ----

export type Area = "contracts" | "insurance" | "bank";
export const AREAS: [Area, string][] = [
  ["contracts", "Verträge"],
  ["insurance", "Versicherungen"],
  ["bank", "Banken"],
];
/** Same fixed labels as the server (pb_hooks/lib/notfall-entries.js KINDS). */
export const NUMBER_KINDS = ["Vertragsnr.", "Kundennr.", "Versicherungsnr.", "Versichertennr.", "Mitgliedsnr.", "Vertragskonto", "Zählernr.", "Rufnr.", "Anschlussnr."];
const MAX_NUMBERS = 6;

export interface EntryNumber {
  art: string;
  wert: string;
}

export interface Entry {
  id: string;
  bereich: Area;
  name: string;
  nummern: EntryNumber[];
  notiz: string;
}

export interface Suggestion {
  /** stable key for "Ausblenden" (kept locked, it holds sender and number) */
  key: string;
  /** add: a new entry from letters; ended: a letter says this entry's contract has ended */
  kind: "add" | "ended";
  entry: Entry;
  letterId: string;
  letterTitle: string;
}

const isArea = (folder: string): folder is Area => AREAS.some(([key]) => key === folder);

/** Partly hidden numbers ("XXXXXX914", "****1234") are useless for cancelling. */
export function isMasked(value: string): boolean {
  return /[x*•]{3,}/i.test(value);
}

/** Numbers compared without spaces, dots, slashes and dashes; very short ones never match. */
function matchKey(value: string): string {
  const key = clean(value).toLowerCase().replace(/[\s./-]/g, "");
  return key.length >= 4 ? key : "";
}

export function newEntryId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(15));
  return Array.from(bytes, (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
}

/** Within each area by name, the order the list and the mail show. */
export function sortEntries(entries: Entry[]): Entry[] {
  const area = (e: Entry) => AREAS.findIndex(([key]) => key === e.bereich);
  return [...entries].sort((a, b) => area(a) - area(b) || a.name.localeCompare(b.name, "de"));
}

/** Same text the server writes for the mail (pb_hooks/lib/notfall-entries.js render). */
export function renderEntries(entries: Entry[]): string {
  const out: string[] = [];
  for (const [key, heading] of AREAS) {
    const blocks = entries.filter((e) => e.bereich === key).map((e) =>
      [`- ${e.name}`, e.nummern.length ? "  " + e.nummern.map((n) => `${n.art} ${n.wert}`).join(" · ") : "", e.notiz ? `  ${e.notiz}` : ""]
        .filter(Boolean).join("\n"));
    if (blocks.length) out.push(heading, blocks.join("\n\n"), "");
  }
  return out.join("\n").trim();
}

function draft(area: Area, letters: ListInput[], numbers: EntryNumber[]): Entry {
  const named = letters.find((letter) => listName(letter.sender));
  const oldest = letters.reduce((a, b) => letterOrder(a) <= letterOrder(b) ? a : b);
  const name = (named && listName(named.sender)) || (area === "bank" ? "" : listName(oldest.title)) || "Ohne Absender";
  return { id: newEntryId(), bereich: area, name, nummern: numbers, notiz: area === "bank" ? "" : agreementTitle(letters, name) };
}

const newest = (letters: ListInput[]) => letters.reduce((a, b) => letterOrder(a) >= letterOrder(b) ? a : b);

/** A prefilled entry for "In Notfallmappe" on a letter; the owner adjusts it before adding. */
export function entryFromLetter(letter: ListInput): Entry {
  const area: Area = isArea(letter.folder) ? letter.folder : "contracts";
  const accepts = area === "bank" ? (f: Fact) => customerNumber(f.label) && isListFact(f) : isListFact;
  return draft(area, [letter], listNumbers([letter], accepts));
}

/** Suggestions for one sender in one area: one per agreement, plus what is left over. */
function senderDrafts(area: Area, letters: ListInput[]): { entry: Entry; letters: ListInput[] }[] {
  if (area === "bank") {
    const { groups, unmatched } = groupAgreements(letters);
    const active = [...groups.filter((group) => !latestCancellation(group)).flat(), ...unmatched.filter((letter) => !letter.contractEnded)];
    if (!active.length) return [];
    return [{ entry: draft(area, active, listNumbers(active, (f) => customerNumber(f.label) && isListFact(f))), letters: active }];
  }
  const { groups, unmatched } = groupAgreements(letters);
  const listed = new Set<string>();
  const out = groups.filter((group) => !latestCancellation(group)).map((group) => {
    const numbers = listNumbers(group);
    for (const n of numbers) listed.add(numberKey(n.wert));
    return { entry: draft(area, group, numbers), letters: group };
  });
  const rest = unmatched.filter((letter) => !letter.contractEnded);
  if (rest.length) {
    // Keep unassigned numbers, without repeating numbers already suggested under an agreement.
    const numbers = listNumbers(rest).filter((n) => !listed.has(numberKey(n.wert)));
    out.push({ entry: draft(area, rest, numbers), letters: rest });
  }
  return out;
}

/**
 * What Vaulty suggests from the letters: new entries (contracts with a usable number, banks also without one)
 * that no entry holds yet, and entries whose contract a newer letter says has ended. Nothing hidden comes back.
 */
export function suggestions(letters: ListInput[], entries: Entry[], hidden: Set<string>): Suggestion[] {
  const live = letters.filter((letter) => !letter.trashed);
  const known = new Set(entries.flatMap((e) => e.nummern.map((n) => matchKey(n.wert))).filter(Boolean));
  const out: Suggestion[] = [];
  const keys = new Set<string>();
  for (const [area] of AREAS) {
    const bySender = new Map<string, ListInput[]>();
    for (const letter of live) {
      if (letter.folder !== area) continue;
      // grouped by the whole sender, not by the shortened name (Prüfrunde 3, A6)
      const id = (listName(letter.sender) ? clean(letter.sender) : listName(letter.title) || "Ohne Absender").toLowerCase();
      bySender.set(id, [...(bySender.get(id) ?? []), letter]);
    }
    for (const [sender, group] of bySender) {
      for (const { entry, letters: source } of senderDrafts(area, group)) {
        if (area !== "bank" && !entry.nummern.length) continue;
        if (entry.nummern.some((n) => known.has(matchKey(n.wert)))) continue;
        if (!entry.nummern.length && entries.some((e) => e.bereich === area && e.name.toLowerCase() === entry.name.toLowerCase())) continue;
        const key = `add|${area}|${sender}|${entry.nummern[0] ? numberKey(entry.nummern[0].wert) : ""}`;
        if (hidden.has(key) || keys.has(key)) continue;
        keys.add(key);
        const from = newest(source);
        out.push({ key, kind: "add", entry, letterId: from.id, letterTitle: from.title });
      }
    }
  }
  out.sort((a, b) => AREAS.findIndex(([k]) => k === a.entry.bereich) - AREAS.findIndex(([k]) => k === b.entry.bereich)
    || a.entry.name.localeCompare(b.entry.name, "de"));

  for (const entry of entries) {
    const numbers = new Set(entry.nummern.filter((n) => !isMasked(n.wert)).map((n) => matchKey(n.wert)).filter(Boolean));
    if (!numbers.size) continue;
    const related = live.filter((letter) => letter.facts.some((f) => isNumberFact(f) && numbers.has(matchKey(f.value))));
    if (!related.length) continue;
    const latest = newest(related);
    // At an exact tie, keep the entry if either letter leaves the contract open.
    if (latest.contractEnded !== true || related.some((l) => letterOrder(l) === letterOrder(latest) && l.contractEnded !== true)) continue;
    const key = `ended|${entry.id}|${latest.id}`;
    if (hidden.has(key)) continue;
    out.push({ key, kind: "ended", entry, letterId: latest.id, letterTitle: latest.title });
  }
  return out;
}

/** Substitute tokens once, so a name that contains a token always stays literal. */
export function renderMailText(template: string, name: string, person: string, lastSeen: string): string {
  const values: Record<string, string> = { "[Dein Name]": name, "[Kontaktname]": person, "[Zuletzt entsperrt]": lastSeen };
  return template.replace(/\[(?:Dein Name|Kontaktname|Zuletzt entsperrt)\]/g, (token) => values[token]);
}
