// Puts locked test mails into the LOCAL mail queue (browser test of the mail import, e.g. SPLIT). From web/:
//   1. Local mailbox: write pb_data/mail-import/address (any address) and pb_data/mail-import/signal-token (48 hex signs).
//   2. Turn the mail import on for the test account in the app (Einstellungen → Mail-Import → Einschalten).
//   3. node tools/test-mail-queue.ts <vaults.mail_recipient of that account> <user id> ../pb_data/mail-import "<subject>" ["<subject>" …]
//   4. Signal the open app: POST http://127.0.0.1:<port, 8090 by default>/api/tresor/mail-signal/<user id> with header
//      X-Tresor-Mail-Signal: <signal-token>. The app imports while it is open and unlocked.
// Every mail: a signature logo embedded in the HTML text, two PDFs, two images and a text file.
// Afterwards remove pb_data/mail-import again (it does not exist locally otherwise).
import { writeFileSync, mkdirSync } from "node:fs";
import { Encrypter } from "age-encryption";
import { PDFDocument, StandardFonts } from "@cantoo/pdf-lib";

const [recipient, owner, dir, ...subjects] = process.argv.slice(2);
if (!recipient || !owner || !dir || !subjects.length) {
  console.log('usage: node tools/test-mail-queue.ts <mail_recipient> <user id> <queue folder> "<subject>" …');
  process.exit(2);
}
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64").replace(/.{76}/g, "$&\r\n");
async function pdf(label: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([595, 842]).drawText(label, { x: 60, y: 500, size: 40, font });
  return new Uint8Array(await doc.save());
}
// The app takes a file's type from its first bytes, so short JPEG/PNG heads are enough here.
const JPG = new Uint8Array([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1]);
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
const part = (mime: string, name: string, bytes: Uint8Array) =>
  [`--XYZ`, `Content-Type: ${mime}; name="${name}"`, `Content-Disposition: attachment; filename="${name}"`, "Content-Transfer-Encoding: base64", "", b64(bytes)].join("\r\n");

async function mail(subject: string): Promise<Uint8Array> {
  const related = [
    "--XYZ", 'Content-Type: multipart/related; boundary="REL"', "",
    "--REL", "Content-Type: text/html; charset=utf-8", "", '<p>Ihr Zugangscode lautet 4711 2233.</p><p>Gesendet von meinem iPhone</p><img src="cid:logo1">',
    "--REL", 'Content-Type: image/png; name="logo.png"', 'Content-Disposition: inline; filename="logo.png"',
    "Content-Transfer-Encoding: base64", "Content-ID: <logo1>", "", b64(PNG), "--REL--",
  ].join("\r\n");
  return new TextEncoder().encode([
    "From: Test <test@example.com>", "To: tresor@test.localhost", `Subject: ${subject}`,
    "Date: Thu, 10 Dec 2026 23:00:00 +0100", "MIME-Version: 1.0", 'Content-Type: multipart/mixed; boundary="XYZ"', "",
    related,
    part("application/pdf", "Gehaltsabrechnung Januar.pdf", await pdf("Gehaltsabrechnung Januar")),
    part("image/jpeg", "beleg1.jpg", JPG),
    part("text/plain", "Notiz.txt", new TextEncoder().encode("Das ist eine Textdatei als eigener Brief.\nZweite Zeile.")),
    part("application/pdf", "Gehaltsabrechnung Februar.pdf", await pdf("Gehaltsabrechnung Februar")),
    part("image/jpeg", "beleg2.jpg", JPG),
    "--XYZ--", "",
  ].join("\r\n"));
}

mkdirSync(`${dir}/${owner}`, { recursive: true });
for (const [i, subject] of subjects.entries()) {
  const id = `testmail${String(Date.now()).slice(-5)}${String(i).padStart(2, "0")}`;
  const enc = new Encrypter();
  enc.addRecipient(recipient);
  writeFileSync(`${dir}/${owner}/${id}.verified.age`, await enc.encrypt(await mail(subject)));
  console.log("queued", id, subject);
}
