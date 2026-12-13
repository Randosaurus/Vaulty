/// <reference path="../../pb_data/types.d.ts" />

// Shared code of pb_hooks/freigabe.pb.js (hook handlers must load it via require).

const LIFETIME_MS = 3 * 60 * 1000;
const MAX_OPEN = 3;

function cleanup(app) {
  app.db().newQuery("DELETE FROM freigaben WHERE expires < {:now}").bind({ now: Date.now() }).execute();
}

function ownRequest(e, app) {
  app = app || $app;
  const id = e.request.pathValue("id");
  if (!/^[a-z0-9]{15}$/.test(id)) throw new NotFoundError();
  let record;
  try {
    record = app.findRecordById("freigaben", id);
  } catch (_) {
    throw new NotFoundError();
  }
  if (record.getString("owner") !== e.auth.id || record.getInt("expires") < Date.now()) throw new NotFoundError();
  return record;
}

/**
 * Locked copy of the Schlüssel: {v, epk, iv, ct} when it was locked for the asking device's key
 * (Freigabe per QR), {v, iv, ct} when locked with the one-time secret from the QR code (Neues Gerät).
 */
function isPairingWrap(w) {
  if (!w || typeof w !== "object" || Array.isArray(w)) return false;
  const keys = Object.keys(w).sort().join(",");
  if (keys !== "ct,epk,iv,v" && keys !== "ct,iv,v") return false;
  return w.v === 1 && (keys === "ct,iv,v" || /^[A-Za-z0-9_-]{87}$/.test(w.epk)) &&
    /^[A-Za-z0-9_-]{16}$/.test(w.iv) && /^[A-Za-z0-9_-]{43,64}$/.test(w.ct);
}

module.exports = { LIFETIME_MS, MAX_OPEN, cleanup, ownRequest, isPairingWrap };
