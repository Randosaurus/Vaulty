// Round-trip tests for web/src/vault.ts. Run: cd web; npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CODE_ALPHABET, CODE_LENGTH, newKey, newCode, codeBlocks, normalizeCode, invalidCodeChar,
  lockWithCode, openWithCode, lockWithPrf, openWithPrf, equalBytes, b64u, unb64u, type Wrap,
} from "../src/vault.ts";

// The server stores copies as JSON; make sure nothing gets lost on the way.
const viaServer = (w: Wrap): Wrap => JSON.parse(JSON.stringify(w));

test("Notfallcode: Länge, Alphabet, keine verwechselbaren Zeichen", () => {
  assert.equal(CODE_ALPHABET.length, 30);
  for (const bad of "0O1ILS") assert.ok(!CODE_ALPHABET.includes(bad));
  for (let i = 0; i < 200; i++) {
    const c = newCode();
    assert.equal(c.length, CODE_LENGTH);
    for (const ch of c) assert.ok(CODE_ALPHABET.includes(ch));
  }
  assert.deepEqual(codeBlocks("ABCDEFGHJKMN"), ["ABCD", "EFGH", "JKMN"]);
});

test("Notfallcode: alle Zeichen etwa gleich häufig", () => {
  const counts = new Map<string, number>();
  const n = 4000;
  for (let i = 0; i < n; i++) for (const ch of newCode()) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  const expected = (n * CODE_LENGTH) / CODE_ALPHABET.length; // ~3200
  for (const ch of CODE_ALPHABET) {
    const c = counts.get(ch) ?? 0;
    assert.ok(Math.abs(c - expected) < expected * 0.12, `${ch}: ${c} statt ~${expected}`);
  }
});

test("Notfallcode-Eingabe: klein, mit Strichen und Leerzeichen geht", () => {
  const code = newCode();
  const typed = codeBlocks(code).join(" - ").toLowerCase();
  assert.equal(normalizeCode(typed), code);
  assert.equal(normalizeCode(code.slice(0, 20)), null);
  assert.equal(invalidCodeChar("AB0D"), "0");
  assert.equal(invalidCodeChar("ab-cd ef"), "");
  // a handwritten 5 read as S still works
  assert.equal(normalizeCode(code.replace(/5/g, "S")), code);
  assert.equal(invalidCodeChar("AS"), "");
});

test("Schlüssel mit Notfallcode verschließen und wieder öffnen", async () => {
  const key = newKey();
  const code = newCode();
  const wrap = viaServer(await lockWithCode(key, code, "user1"));
  assert.ok(!JSON.stringify(wrap).includes(b64u(key)), "Schlüssel darf nicht im Klartext drinstehen");
  const opened = await openWithCode(wrap, code, "user1");
  assert.ok(equalBytes(opened, key));
});

test("Falscher Notfallcode oder fremder Nutzer wird abgelehnt", async () => {
  const key = newKey();
  const code = newCode();
  const wrap = viaServer(await lockWithCode(key, code, "user1"));
  let other = newCode();
  while (other === code) other = newCode();
  await assert.rejects(openWithCode(wrap, other, "user1"));
  await assert.rejects(openWithCode(wrap, code, "user2"));
  const tampered = { ...wrap, ct: b64u(unb64u(wrap.ct).map((b, i) => (i === 0 ? b ^ 1 : b))) };
  await assert.rejects(openWithCode(tampered, code, "user1"));
});

test("Schlüssel mit Passkey-Geheimnis (PRF) verschließen und öffnen", async () => {
  const key = newKey();
  const prf = crypto.getRandomValues(new Uint8Array(32));
  const wrap = viaServer(await lockWithPrf(key, prf, "user1"));
  assert.ok(equalBytes(await openWithPrf(wrap, prf, "user1"), key));
  const otherDevice = crypto.getRandomValues(new Uint8Array(32));
  await assert.rejects(openWithPrf(wrap, otherDevice, "user1"));
  await assert.rejects(openWithPrf(wrap, prf, "user2"));
  // a device copy must not open as an emergency copy and vice versa
  await assert.rejects(openWithCode({ ...wrap, kdf: { name: "PBKDF2", hash: "SHA-256", rounds: 1000, salt: b64u(new Uint8Array(16)) } }, "X", "user1"));
});

// --- Stück 2: Briefe ---
import { newDocKey, lockDocKey, openDocKey, lockJson, openJson, lockPage, openPage, isLockedPage, importDataKey } from "../src/vault.ts";

test("Briefschlüssel: mit Schlüssel verschließen, nur für denselben Brief zu öffnen", async () => {
  const dataKey = await importDataKey(newKey());
  const doc = await newDocKey();
  const wrap = viaServer(await lockDocKey(doc, dataKey, "brief1"));
  const opened = await openDocKey(wrap, dataKey, "brief1");
  assert.equal(opened.raw, undefined); // only the non-extractable key stays in memory
  const sample = viaServer(await lockJson({ x: 1 }, doc, "brief1", "meta"));
  assert.deepEqual(await openJson(sample, opened, "brief1", "meta"), { x: 1 });
  await assert.rejects(openDocKey(wrap, dataKey, "brief2"));
  await assert.rejects(openDocKey(wrap, await importDataKey(newKey()), "brief1"));
});

test("Angaben eines Briefs (JSON) verschließen und öffnen", async () => {
  const doc = await newDocKey();
  const meta = { sender: "Finanzamt", facts: [{ label: "Code", value: "K7MX-Q2PL" }], full_text: "Hallo äöü ß" };
  const wrap = viaServer(await lockJson(meta, doc, "brief1", "meta"));
  assert.ok(!JSON.stringify(wrap).includes("Finanzamt"));
  assert.deepEqual(await openJson(wrap, doc, "brief1", "meta"), meta);
  await assert.rejects(openJson(wrap, doc, "brief2", "meta"));
  await assert.rejects(openJson(wrap, doc, "brief1", "page"));
});

test("Seite verschließen: Kopf TRESOR, Dateityp drin, an Brief gebunden", async () => {
  const doc = await newDocKey();
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5]);
  const locked = await lockPage(jpeg, "image/jpeg", doc, "brief1");
  assert.equal(new TextDecoder().decode(locked.slice(0, 6)), "TRESOR");
  assert.ok(isLockedPage(locked));
  assert.ok(!isLockedPage(jpeg));
  const page = await openPage(locked, doc, "brief1");
  assert.equal(page.mime, "image/jpeg");
  assert.ok(equalBytes(page.bytes, jpeg));
  await assert.rejects(openPage(locked, doc, "brief2"));
  await assert.rejects(openPage(jpeg, doc, "brief1"));
});

// --- Stempel (Prüfrunde 04.12.2026) ---
import { deriveStamp, stampHash } from "../src/vault.ts";
import { createHash } from "node:crypto";

test("Stempel: fest pro Schlüssel, anders bei anderem Schlüssel, Server-Hash = SHA-256 des Texts", async () => {
  const key = newKey();
  const s1 = await deriveStamp(key);
  assert.equal(s1, await deriveStamp(new Uint8Array(key)));
  assert.match(s1, /^[A-Za-z0-9_-]{43}$/); // what the server hook accepts
  assert.notEqual(s1, await deriveStamp(newKey()));
  assert.equal(await stampHash(s1), createHash("sha256").update(s1).digest("hex"));
});

test("Notfall-Kopie mit fremder Rundenzahl wird gar nicht erst gerechnet", async () => {
  const code = newCode();
  const wrap = await lockWithCode(newKey(), code, "user1");
  await assert.rejects(openWithCode({ ...wrap, kdf: { ...wrap.kdf!, rounds: 2_000_000_000 } }, code, "user1"), /Unbekanntes Format/);
});
