/// <reference path="../../pb_data/types.d.ts" />

// The "Stempel": proof that a request comes from a device holding the Schlüssel.
// The device derives it from the Schlüssel (web/src/vault.ts deriveStamp) and sends it in the
// header below with every change. The server only knows its SHA-256 (vaults.proof_hash), so a
// stolen password or login token alone cannot change anything.
// Used by pb_hooks/stempel.pb.js (hook handlers must load shared code via require).

const HEADER = "X-Tresor-Stempel";
const VERSION_HEADER = "X-Tresor-Stand";
const PAGE_MAGIC = [84, 82, 69, 83, 79, 82, 1]; // "TRESOR" + version 1, see web/src/vault.ts lockPage
const AI_ERRORS = ["", "kein_key", "openai_401", "openai_429", "netz", "antwort_unlesbar", "abgebrochen", "sonstiges"];
const MAX_DEVICES = 10;

function vaultOf(ownerId) {
  if (!ownerId) return null;
  try {
    return $app.findFirstRecordByFilter("vaults", "owner = {:o}", { o: ownerId });
  } catch (err) {
    return null;
  }
}

/** Request header; PocketBase lists them lower case with "_" instead of "-". */
function header(e, name) {
  const headers = e.requestInfo().headers || {};
  return String(headers[name.toLowerCase().replace(/-/g, "_")] || "");
}

/** The given Stempel fits the vault: compared without leaking timing information (Prüfrunde 3, A14). */
function stampFits(given, vault) {
  const want = vault ? vault.getString("proof_hash") : "";
  return /^[A-Za-z0-9_-]{43}$/.test(given) && want !== "" && $security.equal($security.sha256(given), want);
}

function stampMatches(e, vault) {
  return stampFits(header(e, HEADER), vault);
}

/** For reading (onRecordEnrich): the request info is a property there, not a function. */
function stampInInfo(info, vault) {
  const headers = (info && info.headers) || {};
  return stampFits(String(headers[HEADER.toLowerCase().replace(/-/g, "_")] || ""), vault);
}

/** Throws unless the request carries the right Stempel for the user's confirmed vault. */
function requireStamp(e) {
  if (e.hasSuperuserAuth()) return null;
  const vault = vaultOf(e.auth ? e.auth.id : "");
  if (!vault || !vault.getBool("confirmed")) throw new ForbiddenError("Bitte zuerst den Tresor einrichten (Notfallcode).");
  if (!stampMatches(e, vault)) throw new ForbiddenError("Ohne deinen Schlüssel lässt sich nichts ändern.");
  return vault;
}

/** Keys of the request body (JSON or form fields; uploaded files are not part of it). */
function bodyKeys(e) {
  return Object.keys(e.requestInfo().body || {});
}

function onlyKeys(e, allowed) {
  for (const k of bodyKeys(e)) {
    if (allowed.indexOf(k) < 0) throw new BadRequestError("Feld darf hier nicht geändert werden: " + k);
  }
}

/** A locked part (key_wrap, meta, ai_key): {v, iv, ct} with base64url strings. */
function isWrap(value) {
  let w = null;
  try {
    w = JSON.parse(toString(value)); // record values are raw JSON bytes
  } catch (err) {
    return false;
  }
  if (!w || typeof w !== "object" || Array.isArray(w)) return false;
  const keys = Object.keys(w).sort().join(",");
  return keys === "ct,iv,v" && w.v === 1 && /^[A-Za-z0-9_-]{16}$/.test(w.iv) && /^[A-Za-z0-9_-]{22,}$/.test(w.ct);
}

/** A Notfall-Kopie: {v, iv, ct, kdf: PBKDF2/SHA-256, 600 000 rounds, salt} (web/src/vault.ts lockWithCode). */
function isCodeWrap(value) {
  let w = null;
  try {
    w = JSON.parse(toString(value));
  } catch (err) {
    return false;
  }
  if (!w || typeof w !== "object" || Array.isArray(w)) return false;
  const k = w.kdf;
  return Object.keys(w).sort().join(",") === "ct,iv,kdf,v" && w.v === 1 &&
    /^[A-Za-z0-9_-]{16}$/.test(w.iv) && /^[A-Za-z0-9_-]{22,}$/.test(w.ct) &&
    !!k && typeof k === "object" && k.name === "PBKDF2" && k.hash === "SHA-256" && k.rounds === 600000 &&
    /^[A-Za-z0-9_-]{22}$/.test(k.salt);
}

/** Every newly uploaded page must be a locked page file ("TRESOR" header, name *.bin). */
function checkNewPages(record) {
  for (const f of record.getUnsavedFiles("pages")) {
    if (!f) continue;
    if (!/\.bin$/i.test(f.originalName || "")) throw new BadRequestError("Nur verschlossene Seiten (.bin) sind erlaubt.");
    const r = f.reader.open();
    let head = [];
    try {
      head = toBytes(r, PAGE_MAGIC.length);
    } finally {
      r.close();
    }
    for (let i = 0; i < PAGE_MAGIC.length; i++) {
      if (head[i] !== PAGE_MAGIC[i]) throw new BadRequestError("Nur verschlossene Seiten sind erlaubt.");
    }
  }
}

/**
 * Letters: the device sends the state it loaded (X-Tresor-Stand). Checked against the stored state
 * and written in one transaction, so two devices can never overwrite each other unnoticed.
 */
function writeIfUnchanged(e, collection, before, message) {
  const app = e.app;
  app.runInTransaction((tx) => {
    const current = tx.findRecordById(collection, e.record.id);
    const expected = header(e, VERSION_HEADER);
    if (expected !== current.getString("updated") || expected !== before.getString("updated")) {
      throw new ApiError(409, message, { conflict: true });
    }
    e.app = tx;
    try {
      e.next();
    } finally {
      e.app = app;
    }
  });
}

module.exports = { HEADER, VERSION_HEADER, header, AI_ERRORS, MAX_DEVICES, vaultOf, stampMatches, stampInInfo, requireStamp, bodyKeys, onlyKeys, isWrap, isCodeWrap, checkNewPages, writeIfUnchanged };
