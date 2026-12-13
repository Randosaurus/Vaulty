import { test } from "node:test";
import assert from "node:assert/strict";
import { Decrypter, Encrypter } from "age-encryption";
import { backupIdentity, mailKeys } from "../src/backup.ts";
import { mailDetails, parseMail, safeFilename, visualMime } from "../src/mail-view.ts";
import { mailTranscript, matches, emptyMeta } from "../src/letter.ts";

test("A separate public mail key encrypts the packet for this device only", async () => {
  const master = new Uint8Array(32).fill(7);
  const { identity, recipient } = await mailKeys(master);
  const backup = await backupIdentity(master);
  assert.notEqual(identity, backup);
  const encrypter = new Encrypter();
  encrypter.addRecipient(recipient);
  const bytes = new TextEncoder().encode("From: test@example.test\r\n\r\nMail");
  const packet = await encrypter.encrypt(bytes);
  const own = new Decrypter();
  own.addIdentity(identity);
  assert.deepEqual(await own.decrypt(packet), bytes);
  const other = new Decrypter();
  other.addIdentity(backup);
  await assert.rejects(() => other.decrypt(packet));
});

test("The original mail and attachment transcript are preserved as separate searchable sections", () => {
  const mail = "Guten Tag,\r\nbitte beachten Sie die neue Lieferadresse.";
  const attachments = "Rechnung 451\nGesamtbetrag 90 Euro";
  const extracted = mailTranscript(mail, attachments);
  assert.equal(extracted, "Mailtext\nGuten Tag,\nbitte beachten Sie die neue Lieferadresse.\n\nText aus den Anhängen\n" + attachments);
  assert.equal(mailTranscript(mail, "Mailtext\n" + mail + "\n\nText aus den Anhängen\n" + attachments), extracted);
  assert.equal(mailTranscript(mail, ""), "Mailtext\nGuten Tag,\nbitte beachten Sie die neue Lieferadresse.");
  assert.equal(mailTranscript("", ""), "Mailtext\n(Kein Nachrichtentext.)");
  const meta = { ...emptyMeta(), full_text: extracted };
  assert.ok(matches({ title: "Test", deadline: "" }, meta, "Lieferadresse Rechnung"));
});

test("An HTML-only mail is displayed as inert text and attachments keep their original bytes", async () => {
  const raw = [
    "From: Test <test@example.test>",
    "Subject: Testbrief",
    "MIME-Version: 1.0",
    "Content-Type: multipart/mixed; boundary=example",
    "",
    "--example",
    "Content-Type: text/html; charset=utf-8",
    "",
    "<p>Ein <b>Test</b>.</p><script>hidden</script><img src=\"https://example.test/never\">",
    "--example",
    "Content-Type: text/plain",
    'Content-Disposition: attachment; filename="probe.txt"',
    "Content-Transfer-Encoding: base64",
    "",
    "SGFsbG8gVHJlc29yIQ==",
    "--example--",
    "",
  ].join("\r\n");
  const mail = await parseMail(new TextEncoder().encode(raw));
  assert.equal(mailDetails(mail).meta.full_text, "Ein Test.");
  assert.equal(mail.attachments[0].filename, "probe.txt");
  assert.equal(new TextDecoder().decode(mail.attachments[0].content as ArrayBuffer), "Hallo Tresor!");
  assert.equal(visualMime(new TextEncoder().encode("<html>")), "application/octet-stream");
  assert.ok(!safeFilename("../a.txt").includes("/"));
});
