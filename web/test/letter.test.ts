// Tests for the AI answer cleanup and the on-device search (web/src/letter.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { fromAi, normDate, parseJson, matches, emptyMeta, titleWithoutCodes } from "../src/letter.ts";

test("Datum wird auf Mittag UTC gesetzt, Unsinn wird leer", () => {
  assert.equal(normDate("2027-01-15"), "2027-01-15 12:00:00.000Z");
  assert.equal(normDate("2027-13-01"), "");
  // Tage, die es nicht gibt (Prüfbericht 03, N2)
  assert.equal(normDate("2026-04-31"), "");
  assert.equal(normDate("2027-02-29"), "");
  assert.equal(normDate("2028-02-29"), "2028-02-29 12:00:00.000Z");
  assert.equal(normDate("1900-02-29"), "");
  assert.equal(normDate("2027-01-15T00:00"), "");
  assert.equal(normDate("15.01.2027"), "");
  assert.equal(normDate(undefined), "");
});

test("KI-Antwort: doppelte Werte fliegen raus, höchstens 8 Angaben", () => {
  const raw = {
    title: "Mietvertrag Lindenstraße 12",
    folder: "housing",
    facts: [
      { label: "Vertragsnummer", value: "MV-2025-04417" },
      { label: "Verwendungszweck", value: "MV 2025 04417" }, // same without spaces? no: dashes differ
      { label: "Kaution", value: "2.340,00 EUR" },
      { label: "Kaution nochmal", value: "2.340,00  EUR" }, // same ignoring spaces
      ...Array.from({ length: 10 }, (_, i) => ({ label: "X" + i, value: "W" + i })),
    ],
    deadline: "",
    deadline_kind: "cancel",
    keywords: ["Miete", "Wohnung", ""],
  };
  const { pub, meta } = fromAi(raw);
  assert.equal(pub.title, "Mietvertrag Lindenstraße 12");
  assert.equal(meta.folder, "housing");
  assert.equal(meta.facts.length, 8);
  assert.equal(meta.facts.filter((f) => f.value.startsWith("2.340")).length, 1);
  assert.equal(meta.deadline_kind, ""); // no deadline -> no kind
  assert.equal(meta.keywords, "Miete, Wohnung");
});

test("KI-Antwort: unbekannter Ordner wird Sonstiges, leerer Titel wird Neuer Brief", () => {
  const { pub, meta } = fromAi({ folder: "geheim", title: "  " });
  assert.equal(meta.folder, "other");
  assert.equal(pub.title, "Neuer Brief");
});

test("KI-Antwort: Frist mit Art", () => {
  const { pub, meta } = fromAi({ deadline: "2027-01-15", deadline_kind: "valid" });
  assert.equal(pub.deadline, "2027-01-15 12:00:00.000Z");
  assert.equal(meta.deadline_kind, "valid");
});

test("Only a boolean true from the AI marks a contract as ended", () => {
  assert.equal(emptyMeta().contract_ended, false);
  assert.equal(fromAi({ contract_ended: true }).meta.contract_ended, true);
  for (const value of [false, undefined, "true", "false", 1, {}]) {
    assert.equal(fromAi({ contract_ended: value }).meta.contract_ended, false);
  }
});

test("JSON aus der KI-Antwort holen", () => {
  assert.deepEqual(parseJson('Hier: {"a": 1} fertig'), { a: 1 });
  assert.throws(() => parseJson("nichts"));
});

test("Suche auf dem Gerät: alle Wörter, Groß/klein egal, auch in Angaben", () => {
  const meta = { ...emptyMeta(), sender: "Vodafone", keywords: "Handy, Mobilfunk", facts: [{ label: "Kundenkennwort", value: "AB12" }] };
  const pub = { title: "Vodafone Kundenkennwort", deadline: "" };
  assert.ok(matches(pub, meta, "handy"));
  assert.ok(matches(pub, meta, "VODAFONE ab12"));
  assert.ok(!matches(pub, meta, "handy steuer"));
});

test("Frist unklar: ungültiges Datum wird nicht still zur leeren Frist", () => {
  const cases: [string, string, string][] = [
    ["2027-02-29", "", "29.02.2027"],
    ["2026-04-31", "", "31.04.2026"],
    ["Ende des Monats", "", "Ende des Monats"],
    ["2028-02-29", "2028-02-29 12:00:00.000Z", ""],
    ["", "", ""], // keine Frist im Brief: kein Hinweis
  ];
  for (const [given, deadline, unclear] of cases) {
    const { pub, meta } = fromAi({ title: "T", deadline: given, deadline_kind: "pay" });
    assert.equal(pub.deadline, deadline, given);
    assert.equal(meta.deadline_unclear, unclear, given);
    assert.equal(meta.deadline_kind, deadline ? "pay" : "", given);
  }
});

test("Wortsuche: Füllwörter zählen nicht, kurze Wörter nur am Wortanfang", () => {
  const meta = { ...emptyMeta(), sender: "Hausverwaltung", full_text: "Die Miete ist spätestens am 3. Werktag zu zahlen. Ihr Mietvertrag." };
  const pub = { title: "Mietvertrag Lindenstraße 12", deadline: "" };
  assert.ok(!matches(pub, meta, "das ist ein test wa")); // "test" steckt nur in "spätestens"
  assert.ok(matches(pub, meta, "Wann ist meine Miete fällig?") === false); // "fällig" steht nicht drin
  assert.ok(matches(pub, meta, "wie zahle ich die Miete?")); // nur "zahle" und "miete" zählen
  assert.ok(matches(pub, meta, "vertrag")); // lange Wörter auch mitten im Wort (Mietvertrag)
  assert.ok(matches(pub, meta, "linden 12"));
  assert.ok(!matches(pub, meta, "ste")); // kurzes Wort nur am Wortanfang
  assert.ok(matches(pub, meta, "die")); // nur Füllwörter: dann zählen sie doch
});

test("Ein von der KI erkannter Code kommt aus dem Titel (Prüfrunde 2, C1b)", () => {
  const facts = [{ label: "Kundenkennwort", value: "AB12-CD34" }, { label: "Kundennummer", value: "4711" }];
  assert.equal(titleWithoutCodes("Vodafone Kundenkennwort AB12-CD34", facts), "Vodafone Kundenkennwort");
  assert.equal(titleWithoutCodes("Kennwort ab12 cd34 für Vodafone", facts), "Kennwort für Vodafone");
  assert.equal(titleWithoutCodes("Vodafone Kunde 4711", facts), "Vodafone Kunde 4711"); // no secret, stays
  assert.equal(titleWithoutCodes("AB12CD34", facts), "Neuer Brief");
  assert.equal(titleWithoutCodes("PIN (1234)", [{ label: "PIN", value: "1234" }]), "PIN");
  assert.equal(titleWithoutCodes("Vertrag 12345 PIN", [{ label: "PIN", value: "1234" }]), "Vertrag 12345 PIN");
  const { pub } = fromAi({ title: "ELSTER Aktivierungs-Code X9Y8-Z7W6", facts: [{ label: "Aktivierungs-Code", value: "X9Y8-Z7W6" }] });
  assert.equal(pub.title, "ELSTER Aktivierungs-Code");
});

test("Prüfrunde 3, A6: Code direkt hinter Buchstaben, Doppel mit Geheimnis-Bezeichnung", () => {
  assert.equal(titleWithoutCodes("Neue Karte PIN4826", [{ label: "PIN", value: "4826" }]), "Neue Karte PIN");
  assert.equal(titleWithoutCodes("Vertrag 148267", [{ label: "PIN", value: "4826" }]), "Vertrag 148267"); // no part of a longer number
  // The same value first as Kundennummer, then as PIN: it counts as PIN, and leaves the title.
  const doubled = fromAi({ title: "Karte 4826", facts: [{ label: "Kundennummer", value: "4826" }, { label: "PIN", value: "4826" }] });
  assert.equal(doubled.pub.title, "Karte");
  assert.deepEqual(doubled.meta.facts, [{ label: "PIN", value: "4826" }]);
  // A code beyond the first eight facts still leaves the title.
  const many = Array.from({ length: 8 }, (_, i) => ({ label: "Angabe " + i, value: "Wert " + i }));
  assert.equal(fromAi({ title: "Brief 9911", facts: [...many, { label: "PIN", value: "9911" }] }).pub.title, "Brief");
});

test("Prüfrunde 4: zusammengeschriebene Geheimnis-Bezeichnungen und Codes mit Strichen", () => {
  assert.equal(titleWithoutCodes("Neue Karte, PIN 4711", [{ label: "KartenPIN", value: "4711" }]), "Neue Karte, PIN");
  assert.equal(titleWithoutCodes("Freigabe 482913", [{ label: "mTAN", value: "482913" }]), "Freigabe");
  assert.equal(titleWithoutCodes("SIM 0000 und 12345678", [{ label: "SIM-PUK", value: "12345678" }, { label: "Kartenpin", value: "0000" }]), "SIM und");
  // ordinary words that only contain the letters stay ordinary
  assert.equal(titleWithoutCodes("Bestand 4711", [{ label: "Bestandsnummer", value: "4711" }]), "Bestand 4711");
  // the same code once with, once without dash: one fact, the secret label wins
  const { meta } = fromAi({ title: "Bank", facts: [{ label: "Kundennummer", value: "12345678" }, { label: "Aktivierungscode", value: "1234-5678" }] });
  assert.deepEqual(meta.facts, [{ label: "Aktivierungscode", value: "12345678" }]);
});

test("fromAi: der Ordner Rechnungen gilt, und die KI setzt nie 'von Hand gewählt'", () => {
  const { meta } = fromAi({ folder: "invoices", title: "Rechnung Malerbetrieb" });
  assert.equal(meta.folder, "invoices");
  assert.equal(meta.folder_manual, false);
  assert.equal(emptyMeta().folder_manual, false);
});
