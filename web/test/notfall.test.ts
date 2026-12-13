// Tests for the Notfallmappe (web/src/notfall.ts, pb_hooks/lib/notfall-entries.js): suggestions from letters
// carry no secrets, no amounts, no bank details; the owner's entries become the mail list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
  entryFromLetter, isListFact, isMasked, relatedCancellation, renderEntries, renderMailText, suggestions,
  type Entry, type ListInput,
} from "../src/notfall.ts";

class BadRequestError extends Error {}
(globalThis as Record<string, unknown>).BadRequestError = BadRequestError;
const server = createRequire(import.meta.url)("../../pb_hooks/lib/notfall-entries.js") as {
  check(value: unknown): Entry[]; render(entries: Entry[]): string; parseOldList(text: string, newId: () => string): Entry[]; KINDS: string[];
};

/** The suggested new entries as the mail would show them (stand-in for the old automatic list). */
const buildList = (letters: ListInput[], entries: Entry[] = [], hidden = new Set<string>()) =>
  renderEntries(suggestions(letters, entries, hidden).filter((s) => s.kind === "add").map((s) => s.entry));

test("Editable mail replaces only tokens in the original text", () => {
  const template = "Hallo [Kontaktname],\n\n[Dein Name] am [Zuletzt entsperrt]. [Unbekannt]";
  assert.equal(renderMailText(template, "Nora & Co.", "Alex [Dein Name]", "04.12.2026 um 19:40 Uhr"),
    "Hallo Alex [Dein Name],\n\nNora & Co. am 04.12.2026 um 19:40 Uhr. [Unbekannt]");
  assert.equal(renderMailText("", "Nora", "Alex", "…"), "");
});

const letter = (folder: string, sender: string, facts: [string, string][], trashed = false): ListInput => ({
  id: "",
  folder,
  sender,
  title: sender ? "" : "Brief",
  facts: facts.map(([label, value]) => ({ label, value })),
  trashed,
  docDate: "",
  created: "2026-01-01 09:00:00.000Z",
  contractEnded: false,
});

const vodafone = (day: number, facts: [string, string][], contractEnded = false): ListInput => ({
  ...letter("contracts", "Vodafone", facts),
  id: String(day),
  docDate: `2026-10-${String(day).padStart(2, "0")} 12:00:00.000Z`,
  contractEnded,
});

test("Prüfrunde 3, A6: ganze Bezeichnung, feste Ausgabe, keine Geheimnisse in der Liste", () => {
  // Extra words around the term still count; the list shows its own label, never the AI's text.
  assert.equal(isListFact({ label: "Ihre Kundennummer", value: "K-1" }), true);
  assert.equal(buildList([letter("contracts", "Telekom", [["Ihre Kunden-Nr.", "K-1"]])]), "Verträge\n- Telekom\n  Kundennr. K-1");
  assert.equal(buildList([letter("contracts", "Nordstrom", [["Kundennummer Strom (bitte immer angeben)", "K-2"]])]), "Verträge\n- Nordstrom\n  Kundennr. K-2");
  // A label that names a secret never counts, whatever else it says.
  assert.equal(isListFact({ label: "Kundennummer (bitte nie weitergeben, PIN 1234)", value: "K-1" }), false);
  // A value that is a secret word, or the same letter's PIN, never goes in.
  assert.equal(isListFact({ label: "Kundennummer", value: "PIN 1234" }), false);
  assert.equal(buildList([letter("contracts", "Bank X", [["Kundennummer", "4826"], ["PIN", "4826"]])]), ""); // no usable number left: no suggestion
  // Two senders that only differ after the shortened name stay apart.
  const long = "A".repeat(85);
  assert.equal(buildList([letter("contracts", long + " Eins", [["Vertragsnummer", "V-1"]]), letter("contracts", long + " Zwei", [["Vertragsnummer", "V-2"]])])
    .split("\n").filter((line) => line.startsWith("- ")).length, 2);
});

test("A cancellation hides only the matching Vodafone agreement", () => {
  const mobile = vodafone(1, [["Vertragsnummer", "M-123"], ["Kundennummer", "111"]]);
  const internet = vodafone(2, [["Vertragsnummer", "I-456"], ["Kundennummer", "222"]]);
  const ended = vodafone(3, [["Vertrags-Nr.", "m- 123"]], true);
  assert.equal(buildList([ended, mobile, internet]), "Verträge\n- Vodafone\n  Vertragsnr. I-456 · Kundennr. 222");
  assert.equal(buildList([ended, mobile]), "");
});

test("A customer number can identify an agreement when the archived letters link it to only one", () => {
  const mobile = vodafone(1, [["Vertragsnummer", "M-123"], ["Kundennummer", "111"]]);
  const internet = vodafone(2, [["Vertragsnummer", "I-456"], ["Kundennummer", "222"]]);
  const ended = vodafone(3, [["Kunden-Nr.", "111"]], true);
  assert.equal(buildList([mobile, internet, ended]), "Verträge\n- Vodafone\n  Vertragsnr. I-456 · Kundennr. 222");
  const customerOnly = vodafone(1, [["Kundennummer", "111"]]);
  assert.equal(buildList([customerOnly, ended]), "");
});

test("Contracts with a shared customer number have separate lines; repeat letters merge", () => {
  const internet = { ...vodafone(2, [["Kundennummer", "111"], ["Vertragsnummer", "I-456"]]), title: "Internetvertrag" };
  const mobile = { ...vodafone(1, [["Kunden-Nr.", "111"], ["Vertrags-Nr.", "M-123"]]), title: "Mobilfunkvertrag" };
  const invoice = { ...vodafone(5, [["Vertragsnummer", "M-123"], ["Vorgangsnummer", "44"]]), title: "Mobilfunkrechnung" };
  assert.equal(buildList([internet, mobile, invoice]), [
    "Verträge",
    "- Vodafone",
    "  Vertragsnr. I-456 · Kundennr. 111",
    "  Internetvertrag",
    "",
    "- Vodafone",
    "  Vertragsnr. M-123 · Kundennr. 111",
    "  Mobilfunkvertrag",
  ].join("\n"));
});

test("Numbers outside the allowlist stay out, also from a letter without an agreement", () => {
  const mobile = vodafone(1, [["Vertragsnummer", "M-123"], ["Kundennummer", "111"]]);
  const internet = vodafone(2, [["Vertragsnummer", "I-456"], ["Kundennummer", "111"]]);
  const customerLetter = vodafone(3, [["Kundennummer", "111"], ["Referenznummer", "321"]]);
  assert.equal(buildList([mobile, internet, customerLetter]), [
    "Verträge",
    "- Vodafone",
    "  Vertragsnr. M-123 · Kundennr. 111",
    "",
    "- Vodafone",
    "  Vertragsnr. I-456 · Kundennr. 111",
  ].join("\n"));
});

test("A title for an active agreement skips cancellation and obvious secret titles", () => {
  const number: [string, string][] = [["Vertragsnummer", "M-123"]];
  const cancellation = { ...vodafone(1, number, true), title: "Kündigungsbestätigung" };
  const access = { ...vodafone(2, number), title: "Kundenkennwort 123456" };
  const contract = { ...vodafone(3, number), title: "Neuer\nMobilfunkvertrag" };
  assert.equal(buildList([cancellation, access, contract]), "Verträge\n- Vodafone\n  Vertragsnr. M-123\n  Neuer Mobilfunkvertrag");
});

test("A missing or shared number leaves the possible agreements visible", () => {
  const mobile = vodafone(1, [["Vertragsnummer", "M-123"], ["Kundennummer", "111"]]);
  const internet = vodafone(2, [["Vertragsnummer", "I-456"], ["Kundennummer", "111"]]);
  const expected = buildList([mobile, internet]);
  for (const facts of [
    [],
    [["Kunden-Nr.", "111"]],
    [["Vertragsnummer", "M-123"], ["Vertragsnummer", "I-456"]],
    [["Vertragsnummer", "X-999"]],
    [["PIN", "111"]],
  ] as [string, string][][]) {
    assert.equal(buildList([mobile, internet, vodafone(3, facts, true)]), expected);
  }
});

test("The letter date takes precedence over filing date; only a newer letter reopens the same agreement", () => {
  const agreement: [string, string][] = [["Vertragsnummer", "M-123"]];
  const original = { ...vodafone(1, agreement), created: "2026-11-15 09:00:00.000Z" };
  const ended = { ...vodafone(3, agreement, true), docDate: "", created: "2026-10-03 09:00:00.000Z" };
  const newer = vodafone(4, agreement);
  assert.equal(buildList([ended, original]), "");
  assert.match(buildList([ended, original, newer]), /M-123/);
  assert.equal(buildList([ended, original, { ...newer, trashed: true }]), "");
  assert.match(buildList([original, { ...ended, trashed: true }]), /M-123/);
});

test("Matching numbers never hide agreements across senders or folders", () => {
  const agreement: [string, string][] = [["Vertragsnummer", "M-123"]];
  const ended = vodafone(3, agreement, true);
  assert.equal(buildList([
    ended,
    letter("contracts", "Telekom", agreement),
    letter("insurance", "Vodafone", agreement),
  ]), "Verträge\n- Telekom\n  Vertragsnr. M-123\n\nVersicherungen\n- Vodafone\n  Vertragsnr. M-123");
  // A cancellation on its own is never suggested as a running contract.
  assert.equal(buildList([{ ...ended, sender: "" }]), "");
});

test("Only letters for the same agreement link to its latest effective cancellation", () => {
  const number: [string, string][] = [["Vertragsnummer", "M-123"], ["Kundennummer", "111"]];
  const mobile = vodafone(1, number);
  const internet = vodafone(2, [["Vertragsnummer", "I-456"], ["Kundennummer", "111"]]);
  const oldCancellation = vodafone(3, number, true);
  const cancellation = vodafone(4, number, true);
  const records = [mobile, internet, oldCancellation, cancellation];
  assert.equal(relatedCancellation(mobile, records)?.id, cancellation.id);
  assert.equal(relatedCancellation(internet, records), undefined);
  assert.equal(relatedCancellation(cancellation, records), undefined);
  assert.equal(relatedCancellation(mobile, [...records, vodafone(5, number)]), undefined);
  assert.equal(relatedCancellation(mobile, [mobile, { ...cancellation, trashed: true }]), undefined);
  assert.equal(relatedCancellation(mobile, [mobile, { ...cancellation, sender: "Telekom" }]), undefined);
  assert.equal(relatedCancellation(mobile, [mobile, { ...cancellation, folder: "bank" }]), undefined);
  assert.equal(relatedCancellation(mobile, [
    mobile, internet, vodafone(5, [["Kundennummer", "111"]], true),
  ]), undefined);
  assert.equal(relatedCancellation(mobile, [
    mobile, vodafone(5, [["Kundennummer", "111"]], true),
  ])?.id, "5");
});

test("Geheimnisse und Beträge kommen nie in die Liste", () => {
  for (const label of ["PIN", "PUK", "PUK 2", "SIM-PIN", "TAN", "Passwort", "Kennwort", "Aktivierungscode", "Zugangsdaten", "Benutzername", "Login",
    "Online-Banking PIN", "Sicherheitscode", "Freischaltcode", "Betrag", "Monatlicher Beitrag", "Zu zahlender Betrag", "Kontostand", "Rate", "Gebühr"]) {
    assert.equal(isListFact({ label, value: "1234" }), false, label);
  }
  assert.equal(isListFact({ label: "Vertragsnummer", value: "12,50 €" }), false);
});

test("Nummern zum Kündigen und Melden kommen rein", () => {
  for (const label of ["Kundennummer", "Vertragsnummer", "Versicherungsnummer", "Policennummer", "Mitgliedsnummer", "Vertragskonto", "Zählernummer", "Rufnummer", "Kunden-Nr."]) {
    assert.equal(isListFact({ label, value: "REF-3456" }), true, label);
  }
  assert.equal(isListFact({ label: "Fällig am", value: "01.02.2027" }), false);
});

test("Connection and other dates stay out while connection numbers remain", () => {
  assert.equal(isListFact({ label: "Anschlusstermin", value: "12.10.2026" }), false);
  assert.equal(isListFact({ label: "Anschlussnummer", value: "NET-261001-02" }), true);
  assert.equal(isListFact({ label: "Vertragsbeginn", value: "nach Freischaltung" }), false);
  assert.equal(isListFact({ label: "Vertragsende", value: "Monatsende" }), false);
  for (const date of ["12.10.2026", "2026-10-12", "2026-10-12T08:30:00Z", "am 12. Oktober 2026"]) {
    assert.equal(isListFact({ label: "Referenz", value: date }), false, date);
  }
  const internet = vodafone(1, [["Vertragsnummer", "I-456"], ["Anschlusstermin", "12.10.2026"], ["Kundennummer", "111"]]);
  assert.equal(buildList([internet]), "Verträge\n- Vodafone\n  Vertragsnr. I-456 · Kundennr. 111");
});

test("Only contracts, insurance and banks appear, excluding letters in the trash", () => {
  const list = buildList([
    letter("contracts", "Telekom", [["Kundennummer", "123"], ["SIM-PIN", "0000"], ["PUK", "12345678"]]),
    letter("contracts", "Telekom", [["Vertragsnummer", "V-9"], ["Kundennummer", "1 2 3"]]),
    letter("insurance", "HUK", [["Versicherungsnummer", "H-1"], ["Beitrag", "50 €"]]),
    letter("bank", "Sparkasse", [["IBAN", "DE00 1111"], ["Online-Banking PIN", "9999"]]),
    letter("bank", "Alte Bank", [["IBAN", "DE99"]], true),
    letter("tax", "Finanzamt", [["Steuernummer", "1/2/3"]]),
    letter("contracts", "", [["Kundennummer", "7"]]),
  ]);
  assert.equal(
    list,
    ["Verträge", "- Brief", "  Kundennr. 7", "", "- Telekom", "  Vertragsnr. V-9 · Kundennr. 123", "", "Versicherungen", "- HUK", "  Versicherungsnr. H-1", "", "Banken", "- Sparkasse"].join("\n")
  );
  assert.ok(!/0000|12345678|9999|50|Finanzamt|Alte Bank/.test(list));
});

test("Steuerzeichen aus Briefen landen nicht in der Liste", () => {
  const list = buildList([letter("bank", "Bank\nBcc: x@evil.example", [["Kundennummer", "K-1\r\n2"]])]);
  assert.equal(list, "Banken\n- Bank Bcc:\n  Kundennr. K-1 2");
});

test("Nur Nummern aus der Erlaubnisliste, Werte nur als Nummer (Prüfrunde 2, A12)", () => {
  for (const label of ["Entsperrnummer", "Transaktionsnummer", "Kreditkartennummer", "Steuernummer", "Referenznummer", "Vorgangsnummer",
    "Ausweisnummer", "Service-Rufnummer", "Hotline-Rufnummer", "Kontakt Rufnummer", "Rechnungsnummer"]) {
    assert.equal(isListFact({ label, value: "4711-0815" }), false, label);
  }
  for (const label of ["Versicherungsscheinnummer", "Police-Nr.", "Mitglieds-Nr.", "Ihre Kundennummer", "Vertrags-ID"]) {
    assert.equal(isListFact({ label, value: "4711-0815" }), true, label);
  }
  assert.equal(isListFact({ label: "Rufnummer", value: "+49 170 1234567" }), true);
  for (const value of ["https://evil.example/1234", "Bitte melden Sie sich unter 0800 1234", "info@evil.example 12", "kein Wert", "1".repeat(41)]) {
    assert.equal(isListFact({ label: "Kundennummer", value }), false, value);
  }
});

test("Namen ohne Links und Adressen, gekürzt, Titel-Ersatz geprüft (Prüfrunde 2, A12)", () => {
  const linked = letter("contracts", "Hausbank Hilfe https://evil.example/login www.evil.example kontakt@evil.example", [["Vertragsnummer", "V-1"]]);
  assert.equal(buildList([linked]), "Verträge\n- Hausbank Hilfe\n  Vertragsnr. V-1");
  const long = letter("contracts", "A".repeat(300), [["Vertragsnummer", "V-2"]]);
  assert.equal(buildList([long]).split("\n")[1], `- ${"A".repeat(79)}…`);
  const secretTitle = { ...letter("contracts", "", [["Vertragsnummer", "V-3"]]), title: "Ihre neue PIN 1234" };
  assert.equal(buildList([secretTitle]), "Verträge\n- Ohne Absender\n  Vertragsnr. V-3");
  const linkTitle = { ...letter("insurance", "", [["Versicherungsnummer", "H-9"]]), title: "Schaden melden: evil.example/x" };
  assert.equal(buildList([linkTitle]), "Versicherungen\n- Schaden melden:\n  Versicherungsnr. H-9");
});

test("Bank details stay out of any folder, including from recognizable values or titles", () => {
  for (const label of ["IBAN", "BIC", "SWIFT-Code", "Kontonummer", "Konto-Nr.", "Empfänger-Kontonummer", "Bankleitzahl", "Account No.", "Bankverbindung"]) {
    assert.equal(isListFact({ label, value: "1234" }), false, label);
  }
  const iban = "DE89 3704 0044 0532 0130 00";
  const contract = { ...vodafone(1, [["Vertragsnummer", "M-123"], ["Referenznummer", iban], ["IBAN", iban], ["BIC", "COBADEFFXXX"]]),
    title: `Rechnung ${iban.toLowerCase()}` };
  const insurance = letter("insurance", "HUK", [["Versicherungsnummer", "H-1"], ["Konto-Nr.", "987654"]]);
  assert.equal(buildList([contract, insurance]), "Verträge\n- Vodafone\n  Vertragsnr. M-123\n\nVersicherungen\n- HUK\n  Versicherungsnr. H-1");
});

test("Bank names and unique customer numbers stay visible while account matching still works locally", () => {
  const current = { ...letter("bank", "Beispielbank", [["IBAN", "DE12 3456"], ["Kundennummer", "K-109"], ["Vorgangsnummer", "V-14"]]),
    id: "bank-current", title: "Girokonto mit Kontonummer 3456" };
  const another = { ...letter("bank", "Beispielbank", [["Kontonummer", "071234"], ["Kunden-Nr.", "K-109"], ["Vorgangsnummer", "77"]]),
    id: "bank-other" };
  const ended = { ...letter("bank", "Beispielbank", [["IBAN", "DE12 3456"]]), id: "bank-ended", docDate: "2026-03-01", contractEnded: true };
  assert.equal(buildList([current, another]), "Banken\n- Beispielbank\n  Kundennr. K-109");
  assert.equal(buildList([current, another, ended]), "Banken\n- Beispielbank\n  Kundennr. K-109");
  assert.equal(buildList([current, ended]), "");
  assert.equal(relatedCancellation(current, [current, another, ended])?.id, "bank-ended");
});

test("Leere Liste", () => {
  assert.equal(buildList([]), "");
});

test("Prüfrunde 4: ein Code mit Strich oder zusammengeschrieben bleibt aus der Liste", () => {
  assert.equal(buildList([letter("bank", "Bank X", [["Kundennummer", "12345678"], ["Aktivierungscode", "1234-5678"]])]), "Banken\n- Bank X");
  assert.equal(isListFact({ label: "KartenPIN-Nummer", value: "4711" }), false);
  assert.equal(buildList([letter("contracts", "Telekom", [["Kundennummer", "K 99"], ["mTAN", "K-99"]])]), "");
});

// ---- Entries kept by hand (since 08.12.2026) ----

const entry = (bereich: Entry["bereich"], name: string, nummern: [string, string][] = [], notiz = ""): Entry =>
  ({ id: "e" + name.toLowerCase().replace(/[^a-z0-9]/g, "").padEnd(8, "0"), bereich, name, nummern: nummern.map(([art, wert]) => ({ art, wert })), notiz });

test("Masked numbers are never suggested", () => {
  assert.equal(isMasked("XXXXXX914"), true);
  assert.equal(isMasked("****1234"), true);
  assert.equal(isMasked("AX-12"), false);
  // The Vodafone unlock-code letters: masked customer numbers, nothing to suggest.
  assert.equal(buildList([letter("contracts", "Vodafone GmbH", [["Kundennummer", "XXXXXX914"], ["Freischaltcode", "1234"]])]), "");
  assert.equal(buildList([letter("contracts", "Vodafone GmbH", [["Kundennummer", "XXXXXX914"], ["Vertragsnummer", "V-7781"]])]),
    "Verträge\n- Vodafone GmbH\n  Vertragsnr. V-7781");
});

test("A suggestion disappears once an entry holds one of its numbers, written any way", () => {
  const letters = [letter("insurance", "HUK", [["Versicherungsnummer", "H-1234"]])];
  assert.equal(buildList(letters), "Versicherungen\n- HUK\n  Versicherungsnr. H-1234");
  // Same number under another label and spelling in the owner's entry: no duplicate.
  assert.equal(buildList(letters, [entry("contracts", "Meine Kfz", [["Vertragsnr.", "h 1234"]])]), "");
  // A different contract of the same sender stays suggested: two Vodafone contracts are two entries.
  assert.equal(buildList([letter("contracts", "Vodafone", [["Vertragsnummer", "M-5555"]])], [entry("contracts", "Vodafone", [["Kundennr.", "K-9999"]])]),
    "Verträge\n- Vodafone\n  Vertragsnr. M-5555");
  // Very short numbers never count as the same.
  assert.equal(buildList([letter("contracts", "A", [["Kundennummer", "77"]])], [entry("contracts", "B", [["Kundennr.", "77"]])]), "Verträge\n- A\n  Kundennr. 77");
  // A bank without numbers is suggested once, until an entry of that name exists.
  const bank = [letter("bank", "Sparkasse", [["IBAN", "DE00 1111"]])];
  assert.equal(buildList(bank), "Banken\n- Sparkasse");
  assert.equal(buildList(bank, [entry("bank", "sparkasse")]), "");
});

test("Hidden suggestions stay hidden; a new contract of the same sender still shows", () => {
  const first = letter("contracts", "Telekom", [["Vertragsnummer", "V-1001"]]);
  const [s] = suggestions([first], [], new Set());
  assert.equal(s.kind, "add");
  assert.equal(buildList([first], [], new Set([s.key])), "");
  // The hidden key holds sender and number: stored locked (mappe.ts lockHidden), never readable.
  assert.match(s.key, /telekom/);
  const second = letter("contracts", "Telekom", [["Vertragsnummer", "V-2002"]]);
  assert.equal(buildList([first, second], [], new Set([s.key])), "Verträge\n- Telekom\n  Vertragsnr. V-2002");
});

test("A newer cancellation suggests removing the entry, never removes it by itself", () => {
  const mine = entry("contracts", "Vodafone", [["Kundennr.", "K-1234"]]);
  const contract = vodafone(1, [["Kundennummer", "K-1234"]]);
  const ended = { ...vodafone(5, [["Kunden-Nr.", "k 1234"]], true), title: "Kündigungsbestätigung" };
  const found = suggestions([contract, ended], [mine], new Set());
  assert.deepEqual(found.map((s) => [s.kind, s.entry.id, s.letterId, s.letterTitle]), [["ended", mine.id, "5", "Kündigungsbestätigung"]]);
  // Hidden ("Behalten"), in the trash or followed by a newer letter: no suggestion.
  assert.equal(suggestions([contract, ended], [mine], new Set([found[0].key])).length, 0);
  assert.equal(suggestions([contract, { ...ended, trashed: true }], [mine], new Set()).length, 0);
  assert.equal(suggestions([contract, ended, vodafone(7, [["Kundennummer", "K-1234"]])], [mine], new Set()).length, 0);
  // Masked or too short numbers of an entry never match a cancellation.
  assert.equal(suggestions([ended], [entry("contracts", "X", [["Kundennr.", "XXXX1234"]])], new Set()).length, 0);
});

test("The letter button prefills an entry", () => {
  const contract = { ...letter("insurance", "VHV Allgemeine Versicherung AG", [["Versicherungsnummer", "VHV-778899"], ["Beitrag", "50 €"], ["IBAN", "DE89 3704 0044 0532 0130 00"]]),
    title: "Hausratversicherung" };
  const draft = entryFromLetter(contract);
  assert.deepEqual({ ...draft, id: "" }, { id: "", bereich: "insurance", name: "VHV Allgemeine Versicherung AG",
    nummern: [{ art: "Versicherungsnr.", wert: "VHV-778899" }], notiz: "Hausratversicherung" });
  assert.match(draft.id, /^[a-z0-9]{15}$/);
  // A letter in an own folder goes to "Verträge" by default.
  assert.equal(entryFromLetter({ ...contract, folder: "own-x" }).bereich, "contracts");
});

test("Server: entries are checked and become the mail list in the old format", () => {
  const list = [
    entry("contracts", "Pfoten Verband e. V.", [["Mitgliedsnr.", "84868"]], "Mitgliedschaft"),
    entry("insurance", "VHV", [["Versicherungsnr.", "V 1"], ["Kundennr.", "K-2"]]),
    entry("bank", "Sparkasse"),
  ];
  const clean = server.check(list);
  assert.equal(server.render(clean), renderEntries(list));
  assert.equal(server.render(clean), "Verträge\n- Pfoten Verband e. V.\n  Mitgliedsnr. 84868\n  Mitgliedschaft\n\n" +
    "Versicherungen\n- VHV\n  Versicherungsnr. V 1 · Kundennr. K-2\n\nBanken\n- Sparkasse");
  assert.deepEqual(server.KINDS, ["Vertragsnr.", "Kundennr.", "Versicherungsnr.", "Versichertennr.", "Mitgliedsnr.", "Vertragskonto", "Zählernr.", "Rufnr.", "Anschlussnr."]);
  const bad = (change: Partial<Entry> | Record<string, unknown>, why: RegExp) =>
    assert.throws(() => server.check([{ ...list[0], ...change }]), why);
  bad({ name: "" }, /Name des Eintrags fehlt/);
  bad({ name: "A".repeat(81) }, /zu lang/);
  bad({ name: "A\u0007B" }, /unerlaubte Zeichen/);
  // Line breaks (pasted text) become spaces: an entry never makes a second line in the mail.
  assert.equal(server.check([{ ...list[0], name: "A\nBcc: x@evil.example" }])[0].name, "A Bcc: x@evil.example");
  bad({ notiz: "Abbuchung von DE89 3704 0044 0532 0130 00" }, /Bankverbindungen/);
  bad({ nummern: [{ art: "IBAN", wert: "1" }] }, /Unbekannte Art/);
  bad({ nummern: [{ art: "Kundennr.", wert: "1", extra: 1 }] }, /unlesbar/);
  bad({ bereich: "tax" }, /Bereich/);
  bad({ id: "x" }, /Kennung/);
  bad({ geheim: "1" }, /unbekanntes Feld/);
  assert.throws(() => server.check([list[0], list[0]]), /Kennung/);
  // Invisible characters are taken out; empty numbers are dropped.
  assert.deepEqual(server.check([{ ...list[0], name: "Pfoten\u2028Verband", nummern: [{ art: "Kundennr.", wert: " " }] }])[0],
    { ...list[0], name: "Pfoten Verband", nummern: [] });
});

test("Server: the old automatic list becomes entries, nothing dropped", () => {
  const old = "Verträge\n- Pfoten Verband e. V. · Mitgliedschaft Pfoten Verband e.V.\n  Mitgliedsnr. 84868\n\n- Vodafone GmbH\n  Kundennr. XXXXXX914\n\n" +
    "- Vodafone GmbH\n  Kundennr. XXXXXXXX222\n\nVersicherungen\n- VHV Allgemeine Versicherung AG\n\nBanken\n- Sparkasse\n  Kundennr. 12 345 · Vertragsnr. V-1";
  let n = 0;
  const entries = server.parseOldList(old, () => `id${String(++n).padStart(8, "0")}`);
  assert.deepEqual(entries.map((e) => [e.bereich, e.name, e.nummern.map((x) => `${x.art} ${x.wert}`).join(" · "), e.notiz]), [
    ["contracts", "Pfoten Verband e. V.", "Mitgliedsnr. 84868", "Mitgliedschaft Pfoten Verband e.V."],
    ["contracts", "Vodafone GmbH", "Kundennr. XXXXXX914", ""],
    ["contracts", "Vodafone GmbH", "Kundennr. XXXXXXXX222", ""],
    ["insurance", "VHV Allgemeine Versicherung AG", "", ""],
    ["bank", "Sparkasse", "Kundennr. 12 345 · Vertragsnr. V-1", ""],
  ]);
  assert.deepEqual(server.check(entries), entries);
  assert.deepEqual(server.parseOldList("", () => "x"), []);
});
