// The user's key (Schlüssel) and its two kinds of locked copies.
// Pure WebCrypto, no DOM: also runs in Node for tests (web/test/vault.test.ts).
//
// - Schlüssel: 32 random bytes, made once on the first device. Locks the letters (Stück 2).
// - Notfallcode: 24 characters from a 30-letter alphabet (~118 bit). The server stores a copy
//   of the Schlüssel locked with it (PBKDF2-SHA256, 600k rounds, then AES-GCM).
// - Passkey: each device's passkey yields a secret via the WebAuthn PRF extension. The server
//   stores one copy of the Schlüssel per device, locked with that secret (HKDF, then AES-GCM).
// - Stempel: derived from the Schlüssel and sent with every change, so the server knows the
//   request comes from a device holding the Schlüssel (it only stores the Stempel's SHA-256).
// Every locked copy carries a version number and is bound to the user id (AES-GCM AAD),
// so copies cannot be swapped between users. The server never sees the Schlüssel.

export const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRTUVWXYZ"; // no 0 O 1 I L S (S looks like 5 when handwritten)
export const CODE_LENGTH = 24; // 6 blocks of 4
const PBKDF2_ROUNDS = 600_000;
const WRAP_VERSION = 1;

export interface Wrap {
  v: number;
  iv: string;
  ct: string;
  kdf?: { name: "PBKDF2"; hash: "SHA-256"; rounds: number; salt: string };
}

const enc = new TextEncoder();

export function b64u(bytes: ArrayBuffer | Uint8Array): string {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of u8) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function unb64u(text: string): Uint8Array<ArrayBuffer> {
  let s = text.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function random(n: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(new ArrayBuffer(n)));
}

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// --- Schlüssel -------------------------------------------------------------

export function newKey(): Uint8Array<ArrayBuffer> {
  return random(32);
}

/** Non-extractable AES key for locking letters (used from Stück 2 on). */
export function importDataKey(raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

// --- Stempel -----------------------------------------------------------------

/** Proof of the Schlüssel for the server (header X-Tresor-Stempel, see pb_hooks/lib/stempel.js). */
export async function deriveStamp(raw: Uint8Array<ArrayBuffer>): Promise<string> {
  const base = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode(`tresor/v${WRAP_VERSION}/stempel`) },
    base,
    256
  );
  return b64u(bits);
}

/** What the server stores (vaults.proof_hash): SHA-256 of the Stempel text, hex. */
export async function stampHash(stamp: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(stamp)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

// --- Notfallcode -----------------------------------------------------------

/** Uniformly random code: rejection sampling, so every character is equally likely. */
export function newCode(): string {
  const limit = 256 - (256 % CODE_ALPHABET.length); // 240
  let code = "";
  while (code.length < CODE_LENGTH) {
    for (const b of random(64)) {
      if (b < limit && code.length < CODE_LENGTH) code += CODE_ALPHABET[b % CODE_ALPHABET.length];
    }
  }
  return code;
}

/** "K7MXQ2PA…" -> ["K7MX", "Q2PA", …] */
export function codeBlocks(code: string): string[] {
  return code.match(/.{1,4}/g) ?? [];
}

/** Accepts lower case, spaces and dashes. Returns null if it cannot be a Notfallcode. */
export function normalizeCode(input: string): string | null {
  const s = input.toUpperCase().replace(/S/g, "5").replace(/[^A-Z0-9]/g, "");
  if (s.length !== CODE_LENGTH) return null;
  for (const ch of s) if (!CODE_ALPHABET.includes(ch)) return null;
  return s;
}

/** First character in the input that cannot be part of a Notfallcode (e.g. "0", "O"), or "". */
export function invalidCodeChar(input: string): string {
  for (const ch of input.toUpperCase().replace(/S/g, "5").replace(/[\s-]/g, "")) if (!CODE_ALPHABET.includes(ch)) return ch;
  return "";
}

function aad(userId: string, purpose: string): Uint8Array<ArrayBuffer> {
  return enc.encode(`tresor/v${WRAP_VERSION}/${purpose}/${userId}`);
}

async function codeKek(code: string, salt: Uint8Array<ArrayBuffer>, rounds: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", enc.encode(code), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: rounds },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function lockWithCode(key: Uint8Array<ArrayBuffer>, code: string, userId: string): Promise<Wrap> {
  const salt = random(16);
  const iv = random(12);
  const kek = await codeKek(code, salt, PBKDF2_ROUNDS);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(userId, "code") }, kek, key);
  return { v: WRAP_VERSION, iv: b64u(iv), ct: b64u(ct), kdf: { name: "PBKDF2", hash: "SHA-256", rounds: PBKDF2_ROUNDS, salt: b64u(salt) } };
}

/** The same stored copy, compared field by field (the order of JSON keys from the server does not matter). */
export function sameWrap(a: Wrap | null | undefined, b: Wrap | null | undefined): boolean {
  if (!a || !b) return false;
  return a.v === b.v && a.iv === b.iv && a.ct === b.ct && (a.kdf?.salt ?? "") === (b.kdf?.salt ?? "") && (a.kdf?.rounds ?? 0) === (b.kdf?.rounds ?? 0);
}

/** Throws if the code is wrong (or the copy was tampered with). */
export async function openWithCode(wrap: Wrap, code: string, userId: string): Promise<Uint8Array<ArrayBuffer>> {
  // Rounds must be exactly ours: a tampered copy could otherwise make the device compute for hours.
  if (wrap.v !== WRAP_VERSION || !wrap.kdf || wrap.kdf.rounds !== PBKDF2_ROUNDS) throw new Error("Unbekanntes Format der Notfall-Kopie.");
  const kek = await codeKek(code, unb64u(wrap.kdf.salt), wrap.kdf.rounds);
  const raw = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(wrap.iv), additionalData: aad(userId, "code") }, kek, unb64u(wrap.ct));
  return new Uint8Array(raw);
}

// --- Small secrets locked with the Schlüssel (e.g. the OpenAI key) ------------

export async function lockSecret(text: string, dataKey: CryptoKey, userId: string, purpose: string): Promise<Wrap> {
  const iv = random(12);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(userId, purpose) }, dataKey, enc.encode(text));
  return { v: WRAP_VERSION, iv: b64u(iv), ct: b64u(ct) };
}

export async function openSecret(wrap: Wrap, dataKey: CryptoKey, userId: string, purpose: string): Promise<string> {
  if (wrap.v !== WRAP_VERSION) throw new Error("Unbekanntes Format.");
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(wrap.iv), additionalData: aad(userId, purpose) }, dataKey, unb64u(wrap.ct));
  return new TextDecoder().decode(plain);
}

// --- Letters -----------------------------------------------------------------
// Each letter has its own random key (Briefschlüssel), locked with the Schlüssel. If the
// Schlüssel ever has to be replaced, only these small copies need re-locking, not every page.
// Everything of a letter is bound to the letter's id (AAD), so nothing can be swapped around.

const PAGE_MAGIC = enc.encode("TRESOR"); // 6 bytes + 1 version byte: never sniffed as an image/PDF
const PAGE_VERSION = 1;

function docAad(docId: string, part: string): Uint8Array<ArrayBuffer> {
  return enc.encode(`tresor/v${WRAP_VERSION}/doc/${docId}/${part}`);
}

export interface DocKey {
  key: CryptoKey;
  /** Only while a new letter is being created (to lock it with the Schlüssel), then wiped. */
  raw?: Uint8Array<ArrayBuffer>;
}

export async function newDocKey(): Promise<DocKey> {
  const raw = random(32);
  return { raw, key: await importDataKey(raw) };
}

/** Locks a new letter's key with the Schlüssel (dataKey = session key). */
export async function lockDocKey(doc: DocKey, dataKey: CryptoKey, docId: string): Promise<Wrap> {
  if (!doc.raw) throw new Error("Briefschlüssel ist nicht mehr verfügbar.");
  const iv = random(12);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: docAad(docId, "key") }, dataKey, doc.raw);
  return { v: WRAP_VERSION, iv: b64u(iv), ct: b64u(ct) };
}

export async function openDocKey(wrap: Wrap, dataKey: CryptoKey, docId: string): Promise<DocKey> {
  if (wrap.v !== WRAP_VERSION) throw new Error("Unbekanntes Format des Briefschlüssels.");
  const raw = new Uint8Array(
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(wrap.iv), additionalData: docAad(docId, "key") }, dataKey, unb64u(wrap.ct))
  );
  const key = await importDataKey(raw);
  raw.fill(0); // only the non-extractable key stays in memory
  return { key };
}

/** Any JSON-able value, locked with a letter's key. */
export async function lockJson(value: unknown, doc: DocKey, docId: string, part: string): Promise<Wrap> {
  const iv = random(12);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: docAad(docId, part) }, doc.key, enc.encode(JSON.stringify(value)));
  return { v: WRAP_VERSION, iv: b64u(iv), ct: b64u(ct) };
}

export async function openJson<T>(wrap: Wrap, doc: DocKey, docId: string, part: string): Promise<T> {
  if (wrap.v !== WRAP_VERSION) throw new Error("Unbekanntes Format.");
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(wrap.iv), additionalData: docAad(docId, part) }, doc.key, unb64u(wrap.ct));
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}

/** Page file: "TRESOR" + version + iv(12) + AES-GCM( mimeLength(1) + mime + bytes ). */
export async function lockPage(bytes: Uint8Array, mime: string, doc: DocKey, docId: string): Promise<Uint8Array<ArrayBuffer>> {
  const mimeBytes = enc.encode(mime);
  if (mimeBytes.length > 255) throw new Error("Ungültiger Dateityp.");
  const plain = new Uint8Array(1 + mimeBytes.length + bytes.length);
  plain[0] = mimeBytes.length;
  plain.set(mimeBytes, 1);
  plain.set(bytes, 1 + mimeBytes.length);
  const iv = random(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: docAad(docId, "page") }, doc.key, plain));
  const out = new Uint8Array(new ArrayBuffer(PAGE_MAGIC.length + 1 + iv.length + ct.length));
  out.set(PAGE_MAGIC, 0);
  out[PAGE_MAGIC.length] = PAGE_VERSION;
  out.set(iv, PAGE_MAGIC.length + 1);
  out.set(ct, PAGE_MAGIC.length + 1 + iv.length);
  return out;
}

export function isLockedPage(file: Uint8Array): boolean {
  return file.length > PAGE_MAGIC.length + 13 && PAGE_MAGIC.every((b, i) => file[i] === b);
}

export async function openPage(file: Uint8Array, doc: DocKey, docId: string): Promise<{ mime: string; bytes: Uint8Array<ArrayBuffer> }> {
  if (!isLockedPage(file) || file[PAGE_MAGIC.length] !== PAGE_VERSION) throw new Error("Seite ist nicht verschlossen oder hat ein unbekanntes Format.");
  const start = PAGE_MAGIC.length + 1;
  const iv = file.slice(start, start + 12);
  const ct = file.slice(start + 12);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: docAad(docId, "page") }, doc.key, ct));
  const mimeLen = plain[0];
  const mime = new TextDecoder().decode(plain.slice(1, 1 + mimeLen));
  return { mime, bytes: plain.slice(1 + mimeLen) };
}

// --- Passkey (PRF) ---------------------------------------------------------

/** Fixed input for the PRF extension; each passkey still gives its own secret. */
export async function prfSalt(): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(`tresor/v${WRAP_VERSION}/prf`)));
}

async function prfKek(prfOutput: ArrayBuffer | Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", prfOutput, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode(`tresor/v${WRAP_VERSION}/device-kek`) },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function lockWithPrf(key: Uint8Array<ArrayBuffer>, prfOutput: ArrayBuffer | Uint8Array<ArrayBuffer>, userId: string): Promise<Wrap> {
  const iv = random(12);
  const kek = await prfKek(prfOutput);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(userId, "device") }, kek, key);
  return { v: WRAP_VERSION, iv: b64u(iv), ct: b64u(ct) };
}

export async function openWithPrf(wrap: Wrap, prfOutput: ArrayBuffer | Uint8Array<ArrayBuffer>, userId: string): Promise<Uint8Array<ArrayBuffer>> {
  if (wrap.v !== WRAP_VERSION) throw new Error("Unbekanntes Format der Geräte-Kopie.");
  const kek = await prfKek(prfOutput);
  const raw = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(wrap.iv), additionalData: aad(userId, "device") }, kek, unb64u(wrap.ct));
  return new Uint8Array(raw);
}

// --- Freigabe per QR (Stück 3) ------------------------------------------------
// A device without the Schlüssel shows a QR code with a fresh public key (ECDH P-256). The
// key travels only inside the QR (URL part after "#", never sent to the server), so even a
// server that is not ours cannot slip in its own key. A device holding the Schlüssel locks it
// for that public key; the server only passes the locked copy on and never can open it.

export interface PairingWrap {
  v: number;
  /** The approving device's one-time public key (raw P-256 point, base64url). */
  epk: string;
  iv: string;
  ct: string;
}

const P256 = { name: "ECDH", namedCurve: "P-256" } as const;

/** One-time key pair of the device asking for the Schlüssel; the private part cannot leave the tab. */
export async function newPairingKeys(): Promise<{ privateKey: CryptoKey; pub: string }> {
  const pair = await crypto.subtle.generateKey(P256, false, ["deriveBits"]);
  return { privateKey: pair.privateKey, pub: b64u(await crypto.subtle.exportKey("raw", pair.publicKey)) };
}

/** A raw uncompressed P-256 point: 65 bytes starting with 4 (87 characters base64url). */
export function isPairingPub(pub: string): boolean {
  if (!/^[A-Za-z0-9_-]{87}$/.test(pub)) return false;
  const bytes = unb64u(pub);
  return bytes.length === 65 && bytes[0] === 4;
}

async function pairingKek(privateKey: CryptoKey, peerPub: string, userId: string, requestId: string): Promise<CryptoKey> {
  if (!isPairingPub(peerPub)) throw new Error("Ungültiger Freigabe-Code.");
  const peer = await crypto.subtle.importKey("raw", unb64u(peerPub), P256, false, []);
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: peer }, privateKey, 256);
  const base = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode(`tresor/v${WRAP_VERSION}/freigabe/${userId}/${requestId}`) },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

/** On the approving device: locks the Schlüssel for the public key from the QR code. */
export async function lockForPairing(key: Uint8Array<ArrayBuffer>, pub: string, userId: string, requestId: string): Promise<PairingWrap> {
  const own = await crypto.subtle.generateKey(P256, false, ["deriveBits"]);
  const kek = await pairingKek(own.privateKey, pub, userId, requestId);
  const iv = random(12);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(userId, "freigabe/" + requestId) }, kek, key);
  return { v: WRAP_VERSION, epk: b64u(await crypto.subtle.exportKey("raw", own.publicKey)), iv: b64u(iv), ct: b64u(ct) };
}

/** On the asking device: throws if the copy was not made for this request. */
export async function openPairing(wrap: PairingWrap, privateKey: CryptoKey, userId: string, requestId: string): Promise<Uint8Array<ArrayBuffer>> {
  if (wrap.v !== WRAP_VERSION) throw new Error("Unbekanntes Format der Freigabe.");
  const kek = await pairingKek(privateKey, wrap.epk, userId, requestId);
  const raw = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(wrap.iv), additionalData: aad(userId, "freigabe/" + requestId) }, kek, unb64u(wrap.ct));
  return new Uint8Array(raw);
}

// --- Neues Gerät von hier aus (Gegenrichtung zur Freigabe per QR) ----------------
// The device holding the Schlüssel shows the QR code: it locks the Schlüssel with a random
// one-time secret that is only inside the QR link (after "#"). The new device scans it, logs in
// and fetches the locked copy once. Whoever sees the QR code in those 3 minutes and also knows
// the password could open it: accepted (ENTSCHEIDUNGEN.md, "Freigabe per QR").

export function newTransferSecret(): string {
  return b64u(random(32));
}

export function isTransferSecret(secret: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(secret);
}

async function transferKek(secret: string, userId: string, requestId: string): Promise<CryptoKey> {
  if (!isTransferSecret(secret)) throw new Error("Ungültiger Code.");
  const base = await crypto.subtle.importKey("raw", unb64u(secret), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode(`tresor/v${WRAP_VERSION}/geraet/${userId}/${requestId}`) },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function lockForTransfer(key: Uint8Array<ArrayBuffer>, secret: string, userId: string, requestId: string): Promise<Wrap> {
  const iv = random(12);
  const kek = await transferKek(secret, userId, requestId);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(userId, "geraet/" + requestId) }, kek, key);
  return { v: WRAP_VERSION, iv: b64u(iv), ct: b64u(ct) };
}

export async function openTransfer(wrap: Wrap, secret: string, userId: string, requestId: string): Promise<Uint8Array<ArrayBuffer>> {
  if (wrap.v !== WRAP_VERSION) throw new Error("Unbekanntes Format.");
  const kek = await transferKek(secret, userId, requestId);
  const raw = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(wrap.iv), additionalData: aad(userId, "geraet/" + requestId) }, kek, unb64u(wrap.ct));
  return new Uint8Array(raw);
}
