// Throwaway test account for browser tests against a LOCAL instance (localhost:8090 by default, TRESOR_BASE for
// another local copy; never the server):
// a vault with a known Notfallcode and three letters (a 5-page PDF, two photos plus a 2-page PDF, a mail with a
// PDF attachment). Usage, from web/ (PowerShell):
//   $env:TRESOR_DEV=1; ..\pocketbase.exe tresor-dev-user <wegwerf-…@tresor.test> <password>   (password not starting with "-")
//   node tools/testkonto.ts <wegwerf-…@tresor.test> <file with the password> <folder for the results>
// Writes <folder>/notfallcode.txt and <folder>/login.json. In the browser panel: put login.json into
// sessionStorage "tresor_auth_tab", reload, "Mit Notfallcode öffnen" with the code, then "Nein, fremdes Gerät".
// Afterwards reset the local data to only dev@ (see CLAUDE.md): delete the account's documents (and their folders in
// pb_data/storage/<documents collection id>/), vaults, devices, notfall, freigaben, the _authOrigins/_externalAuths/
// _mfas/_otps rows and the user, plus pb_data/dev-mails/*.json. sqlite3 prints "\r" on Windows: use tr -d '\r'.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { deflateSync, crc32 } from "node:zlib";
import { PDFDocument, StandardFonts } from "@cantoo/pdf-lib";
import { newKey, newCode, deriveStamp, stampHash, lockWithCode, importDataKey, newDocKey, lockDocKey, lockJson, lockPage } from "../src/vault.ts";

// Another local copy: set TRESOR_BASE, e.g. http://localhost:8191 (never the live server).
const BASE = process.env.TRESOR_BASE ?? "http://localhost:8090";
const [email, pwFile, outDir] = process.argv.slice(2);
if (!email || !pwFile || !outDir) {
  console.log("usage: node tools/testkonto.ts <email> <password file> <output folder>");
  process.exit(2);
}
const password = readFileSync(pwFile, "utf8").trim();

async function api(method: string, path: string, opts: { token?: string; json?: unknown; form?: FormData; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.token) headers.Authorization = opts.token;
  let body: BodyInit | undefined;
  if (opts.json !== undefined) { headers["Content-Type"] = "application/json"; body = JSON.stringify(opts.json); }
  if (opts.form) body = opts.form;
  const res = await fetch(BASE + path, { method, headers, body });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(data)}`);
  return data;
}

/** A plain one-colour PNG with a dark bar, w × h pixels (no image library needed). */
function png(w: number, h: number, shade: number): Uint8Array {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dark = y > h * 0.4 && y < h * 0.5 && x > w * 0.2 && x < w * 0.8;
      raw.fill(dark ? 30 : shade, y * (w * 3 + 1) + 1 + x * 3, y * (w * 3 + 1) + 4 + x * 3);
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}

async function pdf(n: number, label: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= n; i++) {
    const page = doc.addPage([595, 842]);
    page.drawText(label, { x: 60, y: 520, size: 40, font });
    page.drawText(`Seite ${i} von ${n}`, { x: 60, y: 440, size: 60, font });
  }
  return new Uint8Array(await doc.save());
}

const auth = await api("POST", "/api/collections/users/auth-with-password", { json: { identity: email, password } });
const token: string = auth.token;
const uid: string = auth.record.id;

// Vault: first the attempt with the probe hash, then confirmed with the Stempel (like the app's setup).
const key = newKey();
const code = newCode();
const stamp = await deriveStamp(key);
const vault = await api("POST", "/api/collections/vaults/records", {
  token, json: { owner: uid, emergency: await lockWithCode(key, code, uid), confirmed: false, proof_hash: await stampHash(stamp) },
});
await api("PATCH", `/api/collections/vaults/records/${vault.id}`, { token, json: { confirmed: true }, headers: { "X-Tresor-Stempel": stamp, "X-Tresor-Stand": vault.updated } });
const dataKey = await importDataKey(key);

const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(15)), (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
async function letter(title: string, pages: [Uint8Array, string][]): Promise<string> {
  const id = randomId();
  const doc = await newDocKey();
  const meta = await lockJson({ sender: "Testabsender", folder: "other", ai_model: "test", read_pages: pages.length, summary: "Testbrief." }, doc, id, "meta");
  const form = new FormData();
  for (const [k, v] of Object.entries({ id, owner: uid, title, key_wrap: JSON.stringify(await lockDocKey(doc, dataKey, id)), meta: JSON.stringify(meta) })) form.append(k, v);
  for (const [i, [bytes, mime]] of pages.entries()) {
    form.append("pages", new Blob([await lockPage(bytes, mime, doc, id)], { type: "application/octet-stream" }), `seite${i + 1}.bin`);
  }
  const rec = await api("POST", "/api/collections/documents/records", { token, form, headers: { "X-Tresor-Stempel": stamp } });
  await api("PATCH", `/api/collections/documents/records/${id}`, { token, json: { ai_status: "done" }, headers: { "X-Tresor-Stempel": stamp, "X-Tresor-Stand": rec.updated } });
  return id;
}

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64").replace(/.{76}/g, "$&\r\n");
const eml = [
  "From: Test <test@example.com>", "To: tresor@example.com", "Subject: Weiterleitung Vertrag",
  "Date: Thu, 10 Dec 2026 20:00:00 +0100", "MIME-Version: 1.0", 'Content-Type: multipart/mixed; boundary="XYZ"', "",
  "--XYZ", "Content-Type: text/plain; charset=utf-8", "", "Gesendet von meinem iPhone", "",
  "--XYZ", 'Content-Type: application/pdf; name="vertrag.pdf"', 'Content-Disposition: attachment; filename="vertrag.pdf"',
  "Content-Transfer-Encoding: base64", "", b64(await pdf(2, "Anhang")), "--XYZ--", "",
].join("\r\n");

const ids = {
  pdf: await letter("Test PDF fünf Seiten", [[await pdf(5, "Vertrag"), "application/pdf"]]),
  fotos: await letter("Test Fotos und PDF", [[png(800, 1100, 255), "image/png"], [png(800, 1100, 240), "image/png"], [await pdf(2, "Anlage"), "application/pdf"]]),
  mail: await letter("Test Mail mit Anhang", [[new TextEncoder().encode(eml), "message/rfc822"]]),
};
mkdirSync(outDir, { recursive: true });
writeFileSync(`${outDir}/notfallcode.txt`, code);
writeFileSync(`${outDir}/login.json`, JSON.stringify({ token, record: { id: uid, email, collectionId: auth.record.collectionId, collectionName: "users", verified: true } }));
console.log("Konto", uid, "Briefe", JSON.stringify(ids), "Notfallcode und Anmeldung in", outDir);
