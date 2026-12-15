// Tests for SPLIT in the mail import (web/src/mail-split.ts, NEXTSTEPS 9): the word in the subject, which
// attachments become which letters (with real mails through the same parser as the app), and the letter ids.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanSplitWord, DEFAULT_SPLIT_WORD, splitGroups, splitIds, subjectHasWord, subjectWords } from "../src/mail-split.ts";
import { mailDetails, mailFiles, parseMail } from "../src/mail-view.ts";
import { emptyMeta } from "../src/letter.ts";

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64").replace(/.{76}/g, "$&\r\n");
const PDF = (n: number) => new TextEncoder().encode(`%PDF-1.4\n% Datei ${n}\n%%EOF\n`);
const JPG = new Uint8Array([255, 216, 255, 224, 0, 16, 74, 70, 73, 70]);
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0]);
const DOCX = new Uint8Array([80, 75, 3, 4, 20, 0, 6, 0]);

function part(mime: string, name: string, bytes: Uint8Array, disposition = "attachment", extra = ""): string {
  return [
    `Content-Type: ${mime}; name="${name}"`, `Content-Disposition: ${disposition}; filename="${name}"`,
    "Content-Transfer-Encoding: base64", ...(extra ? [extra] : []), "", b64(bytes),
  ].join("\r\n");
}

function mail(subject: string, parts: string[], body = "--XYZ\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nGesendet von meinem iPhone\r\n"): Uint8Array {
  return new TextEncoder().encode([
    "From: Test <test@example.com>", "To: tresor@example.com", `Subject: ${subject}`,
    "MIME-Version: 1.0", 'Content-Type: multipart/mixed; boundary="XYZ"', "",
    body, ...parts.map((p) => `--XYZ\r\n${p}`), "--XYZ--", "",
  ].join("\r\n"));
}

test("SPLIT: the word counts anywhere in the subject, only as a word of its own and written exactly so", () => {
  for (const subject of ["SPLIT gehaltsabrechnungen 2025", "gehaltsabrechnungen SPLIT 2025", "gehaltsabrechnungen 2025 SPLIT", "WG: Gehalt SPLIT", "SPLIT", "(SPLIT) Gehalt"]) {
    assert.ok(subjectHasWord(subject, "SPLIT"), subject);
  }
  for (const subject of ["split gehalt", "Split gehalt", "SPLITTER", "AB-SPLIT", "SPLIT2", "Gehalt 2025", ""]) {
    assert.ok(!subjectHasWord(subject, "SPLIT"), subject);
  }
  assert.ok(!subjectHasWord("SPLIT Gehalt", ""), "an empty word (switched off) never splits");
  assert.ok(subjectHasWord("Lohn a.b Steuer", "a.b") && !subjectHasWord("Lohn axb Steuer", "a.b"), "signs in the word are taken as they are");
});

test("Both words count in the whole subject, also behind the 300 characters of the title (Prüfrunde 8)", async () => {
  // a long subject, folded as mail programs do; and one that looks short (zero-width spaces) but is long
  const long = mail(`${"Weitergeleitet ".repeat(25)}\r\n Ihre Zugangsdaten GEHEIM SPLIT`, [part("application/pdf", "a.pdf", PDF(1))]);
  const hidden = mail(`=?UTF-8?B?${Buffer.from(`WG: Ihre Zugangsdaten${"​".repeat(300)} GEHEIM`).toString("base64")}?=`, []);
  for (const bytes of [long, hidden]) {
    const parsed = await parseMail(bytes);
    assert.ok(!mailDetails(parsed).title.includes("GEHEIM"), "the word lies behind the cut title");
    assert.equal(subjectWords(parsed.subject, "SPLIT", "GEHEIM").secret, true);
  }
  assert.deepEqual(subjectWords((await parseMail(long)).subject, "SPLIT", "GEHEIM"), { split: true, secret: true });
  assert.deepEqual(subjectWords("Rechnung GEHEIMNIS", "SPLIT", "GEHEIM"), { split: false, secret: false });
  assert.deepEqual(subjectWords(undefined, "SPLIT", "GEHEIM"), { split: false, secret: false });
  assert.deepEqual(subjectWords("GEHEIM", "SPLIT", ""), { split: false, secret: false }, "an empty word is switched off");
});

test("SPLIT: the word as typed in the settings", () => {
  assert.equal(DEFAULT_SPLIT_WORD, "SPLIT");
  assert.deepEqual(cleanSplitWord("  SPLIT "), { word: "SPLIT", error: "" });
  assert.deepEqual(cleanSplitWord(""), { word: "", error: "" });
  assert.equal(cleanSplitWord("zwei Wörter").error, "Bitte nur ein Wort ohne Leerzeichen.");
  assert.ok(cleanSplitWord("X".repeat(41)).error);
});

test("SPLIT: every PDF and every other file a letter of its own, all images together, a signature logo left out", async () => {
  const related = [
    "--XYZ", 'Content-Type: multipart/related; boundary="REL"', "",
    "--REL", "Content-Type: text/html; charset=utf-8", "", '<p>Gruß</p><img src="cid:logo1">',
    "--REL", 'Content-Type: image/png; name="logo.png"', "Content-Disposition: inline; filename=\"logo.png\"",
    "Content-Transfer-Encoding: base64", "Content-ID: <logo1>", "", b64(PNG), "--REL--", "",
  ].join("\r\n");
  const raw = mail("Unterlagen SPLIT", [
    part("application/pdf", "Abrechnung Januar.pdf", PDF(1)),
    part("image/jpeg", "foto1.jpg", JPG, "inline"),
    part("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "Brief.docx", DOCX),
    part("application/pdf", "Abrechnung Februar.pdf", PDF(2)),
    part("image/png", "foto2.png", PNG),
  ], related);
  const files = mailFiles(await parseMail(raw));
  assert.equal(files.filter((f) => f.related).length, 1, "the logo is marked as part of the mail text");
  const groups = splitGroups(files);
  assert.deepEqual(groups.map((g) => g.map((f) => f.filename)), [
    ["Abrechnung Januar.pdf"], ["foto1.jpg", "foto2.png"], ["Brief.docx"], ["Abrechnung Februar.pdf"],
  ]);
  assert.deepEqual(groups.map((g) => g.map((f) => f.mime)), [
    ["application/pdf"], ["image/jpeg", "image/png"], ["application/octet-stream"], ["application/pdf"],
  ]);
});

test("SPLIT: a mail with one attachment, or only images, gives one letter (nothing to split)", async () => {
  const one = splitGroups(mailFiles(await parseMail(mail("Gehalt SPLIT", [part("application/pdf", "a.pdf", PDF(1))]))));
  assert.equal(one.length, 1);
  const images = splitGroups(mailFiles(await parseMail(mail("Fotos SPLIT", [part("image/jpeg", "1.jpg", JPG), part("image/jpeg", "2.jpg", JPG)]))));
  assert.equal(images.length, 1);
  assert.equal(images[0].length, 2);
  assert.equal(splitGroups(mailFiles(await parseMail(mail("Nur Text SPLIT", [])))).length, 0);
});

test("SPLIT: letter ids are the same on every try, the last part keeps the mail's id", async () => {
  const a = await splitIds("abcdefghij12345", 4);
  const b = await splitIds("abcdefghij12345", 4);
  assert.deepEqual(a, b);
  assert.equal(a.length, 4);
  assert.equal(a[3], "abcdefghij12345");
  assert.equal(new Set(a).size, 4);
  for (const id of a) assert.match(id, /^[a-z0-9]{15}$/);
  assert.notDeepEqual((await splitIds("zzzzzzzzzz12345", 4)).slice(0, 3), a.slice(0, 3));
});

test("SPLIT: a new letter knows no file names yet", () => {
  assert.deepEqual(emptyMeta().page_names, []);
});

test("SPLIT: more than 30 images become several images letters of at most 30 (Prüfrunde 5)", () => {
  const image = (i: number) => ({ bytes: new Uint8Array(1), mime: "image/jpeg", filename: `foto${i}.jpg`, related: false });
  const files = [{ bytes: new Uint8Array(1), mime: "application/pdf", filename: "Protokoll.pdf", related: false }, ...Array.from({ length: 65 }, (_, i) => image(i + 1))];
  const groups = splitGroups(files);
  assert.deepEqual(groups.map((g) => g.length), [1, 30, 30, 5]);
  assert.equal(groups[3][4].filename, "foto65.jpg");
  // Only images, more than 30: now two letters, so the mail is split
  assert.deepEqual(splitGroups(files.slice(1, 36)).map((g) => g.length), [30, 5]);
});
