// Tests for secret facts (Schwärzen, Schritt 4): placeholders for "Vaulty fragen", "Neu lesen" keeps them,
// blacked-out values, the title and the Notfallmappe.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BLACKED_PART, emptyMeta, fromAi, isSecretFact, keepSecrets, storedSecret, titleWithoutCodes } from "../src/letter.ts";
import { secretMask, withoutNumbers } from "../src/secret-mask.ts";
import { isNumberFact } from "../src/notfall.ts";

const bank = [
  { label: "Online-Banking Login", value: "max.muster77", secret: true },
  { label: "PIN", value: "4826" },
  { label: "Kundennummer", value: "123 456 789" },
];

test("Geheim ist, was markiert ist oder nach Geheimnis klingt", () => {
  assert.equal(isSecretFact(bank[0]), true);
  assert.equal(isSecretFact(bank[1]), true);
  assert.equal(isSecretFact(bank[2]), false);
});

test("Von Hand ausgeschaltet ist eine Angabe nicht geheim, auch wenn die Bezeichnung so klingt", () => {
  const date = { label: "Ihr Aktivierungscode ist gültig bis zum", value: "06.02.2027 um 23:59 Uhr", secret: false };
  assert.equal(isSecretFact(date), false);
  assert.equal(isSecretFact({ ...date, secret: undefined }), true);
  const mask = secretMask([[date]]);
  assert.equal(mask.text("bis 06.02.2027 um 23:59 Uhr"), "bis 06.02.2027 um 23:59 Uhr");
  assert.equal(titleWithoutCodes("PIN-Brief 06.02.2027 um 23:59 Uhr", [date]), "PIN-Brief 06.02.2027 um 23:59 Uhr");
});

test("Nachträglich geschwärzt: eine PIN, die nur wegen der Bezeichnung geheim war, bleibt mit Wert", () => {
  const before = [{ label: "PIN", value: "4826" }, { label: "Kundennummer", value: "1" }];
  // read again with the PIN blacked out: the known value is filled in and locked
  assert.deepEqual(keepSecrets([{ label: "PIN", value: "", secret: true }, { label: "Kundennummer", value: "1" }], before),
    [{ label: "PIN", value: "4826", secret: true }, { label: "Kundennummer", value: "1" }]);
  // read anew with a value: stays as read
  assert.deepEqual(keepSecrets([{ label: "PIN", value: "9999" }], before), [{ label: "PIN", value: "9999" }]);
});

test("Bearbeiten speichert das Schloss nur, wo die Bezeichnung es nicht schon sagt", () => {
  // a PIN merely named so: saved untouched, no flag, so "Neu lesen" reads a new PIN anew
  assert.equal(storedSecret(true, "PIN", undefined), undefined);
  assert.equal(storedSecret(true, "PIN", true), true); // filled in or marked before: stays
  assert.equal(storedSecret(true, "Login", undefined), true); // marked by hand
  assert.equal(storedSecret(false, "Aktivierungscode gültig bis", undefined), false); // switched off against the label
  assert.equal(storedSecret(false, "Login", true), undefined); // switched off, the label says nothing
  const before = [{ label: "PIN", value: "1111" }];
  const saved = before.map((f) => ({ ...f, ...(storedSecret(true, f.label, undefined) !== undefined ? { secret: true } : {}) }));
  assert.deepEqual(keepSecrets([{ label: "PIN", value: "2222" }], saved), [{ label: "PIN", value: "2222" }]);
});

test("Eine geschwärzte Mail-Stelle bleibt bei Vaulty fragen verborgen, auch wenn ihr Schloss aus ist", () => {
  const facts = [{ label: "geheimnis", value: "pippi langstrumpf", secret: false }];
  const mask = secretMask([facts], ["pippi langstrumpf"]);
  const sent = mask.letter({ title: "T", deadline: "" }, { ...emptyMeta(), facts, full_text: "ihr geheimnis lautet: pippi langstrumpf" });
  assert.doesNotMatch(JSON.stringify(sent), /pippi/);
  assert.equal(mask.restore(sent.meta.facts[0].value), "pippi langstrumpf");
});

test("Neu lesen behält auch das Ausschalten, fügt aber nichts hinzu", () => {
  const before = [{ label: "Aktivierungscode gültig bis", value: "06.02.2027", secret: false }];
  // read again under the same label, or the same value under another label: stays not secret
  assert.deepEqual(keepSecrets([{ label: "Aktivierungscode gültig bis:", value: "06.02.2027" }], before),
    [{ label: "Aktivierungscode gültig bis:", value: "06.02.2027", secret: false }]);
  assert.deepEqual(keepSecrets([{ label: "Code gültig bis", value: "06.02.2027" }], before),
    [{ label: "Code gültig bis", value: "06.02.2027", secret: false }]);
  // no longer read: not added back
  assert.deepEqual(keepSecrets([{ label: "Kundennummer", value: "1" }], before), [{ label: "Kundennummer", value: "1" }]);
  // blacked out this time: stays secret
  assert.deepEqual(keepSecrets([{ label: "Aktivierungscode gültig bis", value: "", secret: true }], before),
    [{ label: "Aktivierungscode gültig bis", value: "", secret: true }]);
});

test("Platzhalter ersetzen geheime Werte überall, auch anders geschrieben, und kommen zurück", () => {
  const mask = secretMask([bank, [{ label: "Passwort", value: "1234-5678" }]]);
  const meta = {
    ...emptyMeta(),
    facts: bank,
    summary: "Zugang max.muster77 mit PIN 4826.",
    full_text: "Ihre PIN: 4826\nKonto 48261\nCode 1234 5678",
    keywords: "Bank",
  };
  const sent = mask.letter({ title: "Bank 4826", deadline: "" }, meta);
  const all = JSON.stringify(sent);
  assert.doesNotMatch(all, /max\.muster77|(?<!\d)4826(?!\d)|1234.?5678/);
  assert.match(sent.meta.full_text, /Konto 48261/); // only whole values
  assert.equal(sent.meta.facts[1].value, "⟦Geheim 2⟧");
  assert.equal(sent.meta.facts[2].value, "123 456 789");
  assert.equal(mask.text("Wie ist die PIN 4826?"), "Wie ist die PIN ⟦Geheim 2⟧?");
  assert.equal(withoutNumbers(mask.text("Code 12345678")), "Code ⟦Geheim⟧");
  // every spelling has its own number and comes back exactly as written (Prüfrunde 10)
  const spelled = mask.text("Code 1234.5678 und 1234/5678");
  assert.equal(withoutNumbers(spelled), "Code ⟦Geheim⟧ und ⟦Geheim⟧");
  assert.equal(mask.restore(spelled), "Code 1234.5678 und 1234/5678");
  assert.equal(mask.restore("Deine PIN ist ⟦Geheim 2⟧, Login ⟦ Geheim 1 ⟧, unbekannt ⟦Geheim 9⟧."),
    "Deine PIN ist 4826, Login max.muster77, unbekannt ⟦Geheim 9⟧.");
  assert.equal(withoutNumbers("PIN ⟦Geheim 2⟧"), "PIN ⟦Geheim⟧");
});

test("Kurze geheime Werte gehen als Angabe nicht hinaus, ohne den Text zu zerlegen", () => {
  const mask = secretMask([[{ label: "PIN", value: "12" }]]);
  const sent = mask.letter({ title: "T", deadline: "" }, { ...emptyMeta(), facts: [{ label: "PIN", value: "12" }], full_text: "Seite 12" });
  assert.match(sent.meta.facts[0].value, /^⟦Geheim 1⟧$/);
  assert.equal(sent.meta.full_text, "Seite 12");
});

test("Ohne Geheimnisse bleibt alles, wie es ist", () => {
  const mask = secretMask([[{ label: "Kundennummer", value: "4711" }]]);
  assert.equal(mask.text("Kunde 4711"), "Kunde 4711");
});

test("Geschwärzte Werte werden zu geheimen Angaben ohne Wert", () => {
  const { meta } = fromAi({
    title: "Neue PIN",
    facts: [
      { label: "PIN", value: "[geschwärzt]" },
      { label: "Passwort", value: "geschwärzt" },
      { label: "Kundennummer", value: "4711" },
    ],
  });
  assert.deepEqual(meta.facts, [
    { label: "PIN", value: "", secret: true },
    { label: "Passwort", value: "", secret: true },
    { label: "Kundennummer", value: "4711" },
  ]);
  const mask = secretMask([meta.facts]);
  assert.equal(mask.letter({ title: "", deadline: "" }, { ...emptyMeta(), facts: meta.facts }).meta.facts[0].value, "[geschwärzt]");
});

test("Neu lesen behält geheime Angaben", () => {
  const before = [{ label: "PIN", value: "4826", secret: true }, { label: "Login", value: "max", secret: true }, { label: "Kundennummer", value: "1" }];
  // the AI sees the PIN blacked out again, the login not at all
  const fresh = [{ label: "PIN:", value: "", secret: true }, { label: "Kundennummer", value: "2" }];
  assert.deepEqual(keepSecrets(fresh, before), [
    { label: "PIN", value: "4826", secret: true },
    { label: "Kundennummer", value: "2" },
    { label: "Login", value: "max", secret: true },
  ]);
  // a normal letter: the AI reads the value again under another label
  assert.deepEqual(keepSecrets([{ label: "Zugangsdaten", value: "MAX" }], [{ label: "Login", value: "max", secret: true }]),
    [{ label: "Login", value: "max", secret: true }]);
  assert.deepEqual(keepSecrets([{ label: "A", value: "1" }], []), [{ label: "A", value: "1" }]);
});

test("Geheime Werte verlassen den Titel, auch von Hand markierte", () => {
  assert.equal(titleWithoutCodes("Bank Zugang max.muster77", [{ label: "Login", value: "max.muster77", secret: true }]), "Bank Zugang");
  assert.equal(titleWithoutCodes("Bank Zugang max.muster77", [{ label: "Login", value: "max.muster77" }]), "Bank Zugang max.muster77");
});

test("Die Notfallmappe schlägt keine geheime Nummer vor", () => {
  assert.equal(isNumberFact({ label: "Kundennummer", value: "123456" }), true);
  assert.equal(isNumberFact({ label: "Kundennummer", value: "123456", secret: true }), false);
});

test("Ein Teil eines Werts kann geschwärzt sein, dann lässt er sich eintragen", () => {
  assert.equal(BLACKED_PART.test("[geschwärzt] nach 12 Monaten Belieferung"), true);
  assert.equal(BLACKED_PART.test("Code [geschwärzt 9]"), true);
  assert.equal(BLACKED_PART.test("150 € nach 12 Monaten"), false);
});
