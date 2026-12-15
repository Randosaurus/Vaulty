// Tests for blacked-out passages of a mail text (Schwärzen, Schritt 5, web/src/text-redact.ts) and how
// "Vaulty fragen" hides them (secret-mask.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { blackOutText, cleanRedactedTexts, restoreBlackedFacts, secretRanges, titleWithoutPassages, titleWithoutSecrets } from "../src/text-redact.ts";
import { secretMask, withoutNumbers } from "../src/secret-mask.ts";
import { emptyMeta, titleWithoutCodes } from "../src/letter.ts";

test("Markierte Stellen: bereinigt, ohne Doppelte, nicht zu kurz", () => {
  assert.deepEqual(cleanRedactedTexts([" 4711 2233 ", "4711 2233", "ab", 5, "Sommer!2026", "x".repeat(501)]), ["4711 2233", "Sommer!2026"]);
  assert.deepEqual(cleanRedactedTexts("nein"), []);
});

test("Die KI bekommt jede markierte Stelle geschwärzt, überall und auch anders geschrieben", () => {
  const secrets = ["4711 2233", "Sommer!2026"];
  const text = "Ihr Code: 4711 2233. Nochmal: 4711-2233 oder 47112233.\nPasswort:Sommer!2026, nicht 47112234.";
  const out = blackOutText(text, secrets);
  assert.equal(out, "Ihr Code: [geschwärzt 1]. Nochmal: [geschwärzt 1] oder [geschwärzt 1].\nPasswort:[geschwärzt 2], nicht 47112234.");
  // exactly as marked, even inside a word
  assert.equal(blackOutText("KundenPasswortSommer!2026xyz", ["Sommer!2026"]), "KundenPasswort[geschwärzt 1]xyz");
  // the longer passage wins over a shorter one inside it
  assert.equal(blackOutText("PIN 1234 und Code 1234-9999", ["1234", "1234-9999"]), "PIN [geschwärzt 1] und Code [geschwärzt 2]");
  assert.equal(blackOutText("nichts geheim", []), "nichts geheim");
  assert.deepEqual(secretRanges("ab 4711 2233", secrets), [{ start: 3, end: 12, n: 1 }]);
});

test("Angaben mit Marke bekommen den echten Text zurück und sind geheim", () => {
  const facts = restoreBlackedFacts([
    { label: "Zugangscode", value: "[geschwärzt 1]" },
    { label: "Login", value: "max / [geschwärzt 2]" },
    { label: "Unbekannt", value: "[geschwärzt 9]" },
    { label: "Kunde", value: "4711" },
  ], ["4711 2233", "Sommer!2026"]);
  assert.deepEqual(facts, [
    { label: "Zugangscode", value: "4711 2233", secret: true },
    { label: "Login", value: "max / Sommer!2026", secret: true },
    { label: "Unbekannt", value: "[geschwärzt 9]", secret: true },
    { label: "Kunde", value: "4711" },
  ]);
});

test("Vaulty fragen schickt markierte Stellen nur als Platzhalter, auch mitten im Wort", () => {
  const mask = secretMask([[]], ["4711 2233", "Sommer!2026"]);
  const sent = mask.letter({ title: "Code 4711 2233", deadline: "" }, { ...emptyMeta(), full_text: "Mailtext\nIhr Code 4711-2233, Kennwort:Sommer!2026xy" });
  assert.doesNotMatch(JSON.stringify(sent), /4711.?2233|Sommer!2026/);
  assert.equal(mask.restore("Der Code ist ⟦Geheim 1⟧."), "Der Code ist 4711 2233.");
  assert.equal(withoutNumbers(mask.text("Was ist 47112233?")), "Was ist ⟦Geheim⟧?");
});

// Prüfrunde 8: the cases the auditors showed. Nothing of a marked passage or a secret value may stay readable.
const leaks = (sent: unknown, ...values: string[]) => values.filter((v) => JSON.stringify(sent).includes(v));

test("Prüfrunde 8: eine Stelle über eine Leerzeile bleibt verborgen, auch wenn die Angabe sie ohne Umbruch hat", () => {
  const passage = "max.muster77\n\nPasswort: Sommer-2026!";
  const mail = "Benutzername: max.muster77\n\nPasswort: Sommer-2026!\nViele Grüße";
  // the AI named the passage as a fact; "Bearbeiten" saved it in a one-line field, without the line breaks
  const facts = [{ label: "Zugang", value: "max.muster77Passwort: Sommer-2026!", secret: true }];
  const mask = secretMask([facts], [passage]);
  const sent = mask.letter({ title: "Zugang", deadline: "" }, { ...emptyMeta(), full_text: mail, facts });
  assert.deepEqual(leaks(sent, "muster77", "Sommer"), []);
  assert.equal(mask.restore("⟦Geheim 1⟧"), "max.muster77Passwort: Sommer-2026!");
  // the fact alone (no passage) finds it too, as when the AI saw it on a page
  assert.deepEqual(leaks(secretMask([facts]).text(mail), "muster77", "Sommer"), []);
  assert.deepEqual(leaks(blackOutText(mail, [passage]), "muster77", "Sommer"), []);
});

test("Prüfrunde 8: ein Code Ziffer für Ziffer in eigenen Zeilen (Tabellenzellen) bleibt verborgen", () => {
  for (const body of ["Ihr Code:\n4\n8\n2\n6\n9\n9\nGültig nur kurz", "Ihr Code:\n4\n\n8\n\n2\n\n6\n\n9\n\n9\n", "Ihr Code: 4 \t 8 \t 2 \t 6 \t 9 \t 9"]) {
    const passages = ["482699", body.slice(body.indexOf("4"), body.lastIndexOf("9") + 1)];
    assert.doesNotMatch(blackOutText(body, passages), /\d\s*\d/, body);
    assert.doesNotMatch(secretMask([[]], passages).text(body), /\d\s*\d/, body);
    // the subject spelling alone is enough
    assert.doesNotMatch(blackOutText(body, ["482699"]), /\d\s*\d/, body);
  }
});

test("Prüfrunde 8: geheime Werte mit mehreren Trennzeichen bleiben in Frage, Text und Titel verborgen", () => {
  const facts = [{ label: "Steuernummer", value: "12 / 345 / 67890", secret: true }, { label: "PIN / PUK", value: "4826 / 12345678" }];
  const mask = secretMask([facts]);
  assert.equal(mask.text("Zu welchem Bescheid gehört die Steuernummer 12 / 345 / 67890?"), "Zu welchem Bescheid gehört die Steuernummer ⟦Geheim 1⟧?");
  const other = "Steuernummer 12/345/67890, PIN / PUK: 4826 / 12345678";
  assert.equal(mask.text(other), "Steuernummer ⟦Geheim 3⟧, PIN / PUK: ⟦Geheim 2⟧");
  assert.equal(mask.restore(mask.text(other)), other);
  assert.equal(titleWithoutCodes("Bescheid 12 / 345 / 67890", facts), "Bescheid");
  // still only whole: a PIN 4826 leaves 48261 and 14826 alone
  assert.equal(secretMask([[{ label: "PIN", value: "4826" }]]).text("48261 14826 4826"), "48261 14826 ⟦Geheim 1⟧");
});

test("Prüfrunde 9: nur Buchstaben und Ziffern zählen, dazwischen darf alles stehen", () => {
  // two separators side by side (Fable, Opus): the value did not even find itself
  const facts = [
    { label: "Passwort", value: "kR7--mQ2x" },
    { label: "Zugangslink", value: "https://portal.example.de/start?t=Zx81" },
    { label: "Kennwort", value: "Kx7.-q2Lm", secret: true },
  ];
  const mask = secretMask([facts]);
  const question = "Wofür ist kR7--mQ2x, wohin führt https://portal.example.de/start?t=Zx81 und was ist Kx7.-q2Lm?";
  assert.deepEqual(leaks(mask.text(question), "kR7", "mQ2x", "portal", "Zx81", "Kx7", "q2Lm"), []);
  assert.equal(titleWithoutCodes("Zugang kR7--mQ2x Portal", facts), "Zugang Portal");
  // any other sign between, in any number: comma, colon, brackets, stars
  const pin = secretMask([[{ label: "PIN", value: "4826" }]]);
  const spellings = "4,8,2,6 | 48:26 | (48) 26 | 4*8*2*6 | 4 - - 8 2 6";
  assert.equal(withoutNumbers(pin.text(spellings)), "⟦Geheim⟧ | ⟦Geheim⟧ | (⟦Geheim⟧ | ⟦Geheim⟧ | ⟦Geheim⟧");
  assert.equal(pin.restore(pin.text(spellings)), spellings);
  // still only whole: no longer number is cut apart, a word stays a word
  assert.equal(pin.text("48261 14826 148,26"), "48261 14826 148,26");
  assert.equal(withoutNumbers(secretMask([[{ label: "Passwort", value: "Rot-Fuchs" }]]).text("Rotfuchsbau, Rot: Fuchs")), "Rotfuchsbau, ⟦Geheim⟧");
  // a marked passage with a label (Fable's test): "PIN: 8842" in the title
  assert.equal(titleWithoutPassages("PIN: 8842 Karte", ["PIN ....... 8842"]), "Karte");
  assert.equal(blackOutText("Ihre PIN: 8842.", ["PIN ....... 8842"]), "Ihre [geschwärzt 1].");
});

test("Prüfrunde 9: der Titel verliert Angaben und markierte Stellen in einem Durchgang", () => {
  // Sol: the line "PIN 4826 PUK 12345678" marked as one passage, the PIN also a secret fact of its own
  const pin = [{ label: "PIN", value: "4826" }];
  assert.equal(titleWithoutSecrets("Karte PIN 4826 PUK 12345678 neu", pin, ["PIN 4826 PUK 12345678"]), "Karte neu");
  // Sonnet: a shorter secret fact at the start of a longer one
  const both = [{ label: "PIN", value: "4826" }, { label: "PIN / PUK", value: "4826 / 12345678" }];
  assert.equal(titleWithoutCodes("PIN / PUK: 4826 / 12345678", both), "PIN / PUK");
  assert.equal(titleWithoutSecrets("Brief ohne Geheimes", pin, ["PUK 12345678"]), "Brief ohne Geheimes");
  assert.equal(titleWithoutSecrets("Code [geschwärzt 2] 4826", pin, []), "Code");
});

test("Prüfrunde 8: zwei Markierungen, die sich überschneiden, lassen nichts offen", () => {
  const cases: [string, string[], string[]][] = [
    // a shorter passage at the start of a longer one (Fable)
    ["PIN / PUK: 4826 / 12345678\nGib beim ersten Start 4826 ein", ["4826 / 12345678", "4826"], ["4826", "12345678"]],
    // one word of overlap (Opus)
    ["Ihr Zugangscode lautet 4711 2233.", ["4711 2233", "Zugangscode lautet 4711"], ["4711", "2233", "lautet"]],
  ];
  for (const [text, passages, hidden] of cases) {
    assert.deepEqual(leaks(blackOutText(text, passages), ...hidden), [], text);
    assert.deepEqual(leaks(secretMask([[]], passages).text(text), ...hidden), [], text);
    const ranges = secretRanges(text, passages);
    assert.ok(ranges.every((r, i) => i === 0 || r.start >= ranges[i - 1].end), "the marking screen gets no overlapping places");
  }
  assert.equal(blackOutText("Ihr Zugangscode lautet 4711 2233.", ["4711 2233", "Zugangscode lautet 4711"]), "Ihr [geschwärzt 2].");
});

test("Markierte Stellen und Marken verlassen den Titel", () => {
  assert.equal(titleWithoutPassages("123456 ist dein Code", ["123456"]), "ist dein Code");
  assert.equal(titleWithoutPassages("Zugang Portal [geschwärzt 1]", []), "Zugang Portal");
  assert.equal(titleWithoutPassages("Code: [geschwärzt]", []), "Code");
  assert.equal(titleWithoutPassages("Rechnung Dezember", ["123456"]), "Rechnung Dezember");
  assert.equal(titleWithoutPassages("123456", ["123456"]), "Neuer Brief");
});

test("Prüfrunde 10: die Antwort zeigt jede verdeckte Stelle so, wie sie im Brief stand", () => {
  // Fable: a PIN 4826 also hides the amount 48,26 €; the answer must not turn it into 4826 €
  const facts = [{ label: "PIN", value: "4826" }, { label: "Passwort", value: "kR7$mQ2x!" }];
  const mask = secretMask([facts], ["Kennwort: Sommer-2026"]);
  const letter = "Rechnung über 48,26 €, Termin 48:26, PIN 4826, Passwort kR7$mQ2x!, Kennwort: sommer 2026";
  const sent = mask.letter({ title: "Rechnung 48,26 €", deadline: "" }, { ...emptyMeta(), facts, full_text: letter });
  assert.deepEqual(leaks(sent, "4826", "48,26", "48:26", "kR7", "mQ2x", "ommer"), []);
  // the AI quotes the placeholders as given; each comes back as written there
  const said = sent.meta.full_text;
  assert.equal(mask.restore(said), letter);
  assert.equal(mask.restore(`Der Betrag war ${said.match(/über (⟦Geheim \d+⟧)/)![1]} €.`), "Der Betrag war 48,26 €.");
  assert.equal(mask.restore(`Deine PIN ist ${sent.meta.facts[0].value}.`), "Deine PIN ist 4826.");
  assert.equal(mask.restore(sent.meta.facts[1].value), "kR7$mQ2x!");
  // the same spelling keeps one number everywhere: in the question, the facts and the text
  assert.equal(mask.text("Welche PIN, 4826?"), `Welche PIN, ${sent.meta.facts[0].value}?`);
  assert.notEqual(said.match(/über (⟦Geheim \d+⟧)/)![1], sent.meta.facts[0].value);
});
