/// <reference path="../pb_data/types.d.ts" />

// Freigabe per QR (Stück 3, web/src/views/freigabe.ts).
// 1. The asking device (logged in, Tresor still closed) opens a request: POST /api/tresor/freigabe.
//    Its one-time public key is only in the QR code, the server never gets it.
// 2. A device holding the Schlüssel answers with the locked copy: POST /api/tresor/freigabe/{id}.
//    This needs the Stempel, so a password alone can never answer a request.
// 3. The asking device fetches the copy once: GET /api/tresor/freigabe/{id} (deleted on pickup).
// Other way round (Neues Gerät, Einstellungen → Geräte): the device with the Schlüssel opens the request and
// answers it at once (copy locked with a secret that is only in the QR code), then watches with ?peek=1
// until the new device has picked it up.
// Requests end after 3 minutes; at most 3 open requests per account.

routerAdd("POST", "/api/tresor/freigabe", (e) => {
  const s = require(`${__hooks}/lib/stempel.js`);
  const f = require(`${__hooks}/lib/freigabe.js`);
  const vault = s.vaultOf(e.auth.id);
  if (!vault || !vault.getBool("confirmed")) throw new BadRequestError("Der Tresor ist noch nicht eingerichtet.");
  const body = e.requestInfo().body || {};
  const name = String(body.name || "").replace(/[^A-Za-z0-9ÄÖÜäöüß .()-]/g, "").trim().slice(0, 40) || "Gerät";
  let id = "";
  $app.runInTransaction((app) => {
    f.cleanup(app);
    const open = app.findRecordsByFilter("freigaben", "owner = {:o}", "created", 0, 0, { o: e.auth.id });
    for (let i = 0; i <= open.length - f.MAX_OPEN; i++) app.delete(open[i]); // oldest go first
    const record = new Record(app.findCollectionByNameOrId("freigaben"));
    record.set("owner", e.auth.id);
    record.set("name", name);
    record.set("expires", Date.now() + f.LIFETIME_MS);
    app.save(record);
    id = record.id;
  });
  return e.json(200, { id: id, lifetimeMs: f.LIFETIME_MS });
}, $apis.requireAuth("users"));

routerAdd("GET", "/api/tresor/freigabe/{id}", (e) => {
  const f = require(`${__hooks}/lib/freigabe.js`);
  // "peek": the device that showed the QR code only asks whether the copy was picked up yet
  const peek = e.request.url.query().get("peek") === "1";
  let record;
  let wrap = null;
  // Read and delete in one transaction: two fetches at once cannot both get the copy (Prüfrunde 3, A14).
  $app.runInTransaction((tx) => {
    record = f.ownRequest(e, tx);
    try {
      wrap = JSON.parse(toString(record.get("wrap")));
    } catch (_) {
      wrap = null;
    }
    if (wrap && !peek) tx.delete(record); // the locked copy is handed out exactly once
  });
  return e.json(200, { name: record.getString("name"), expires: record.getInt("expires"), answered: !!wrap, wrap: peek ? null : wrap });
}, $apis.requireAuth("users"));

routerAdd("POST", "/api/tresor/freigabe/{id}", (e) => {
  const s = require(`${__hooks}/lib/stempel.js`);
  const f = require(`${__hooks}/lib/freigabe.js`);
  s.requireStamp(e);
  s.onlyKeys(e, ["wrap"]);
  const wrap = (e.requestInfo().body || {}).wrap;
  if (!f.isPairingWrap(wrap)) throw new BadRequestError("Ungültige Freigabe.");
  $app.runInTransaction((app) => {
    const record = f.ownRequest(e, app);
    let old = null;
    try {
      old = JSON.parse(toString(record.get("wrap")));
    } catch (_) {
      old = null;
    }
    if (old) throw new BadRequestError("Diese Anfrage ist schon freigegeben.");
    record.set("wrap", wrap);
    app.save(record);
  });
  return e.json(200, { ok: true });
}, $apis.requireAuth("users"));

routerAdd("DELETE", "/api/tresor/freigabe/{id}", (e) => {
  const f = require(`${__hooks}/lib/freigabe.js`);
  try {
    $app.delete(f.ownRequest(e));
  } catch (_) {
    // already gone
  }
  return e.noContent(204);
}, $apis.requireAuth("users"));

cronAdd("freigaben-aufraeumen", "*/10 * * * *", () => {
  require(`${__hooks}/lib/freigabe.js`).cleanup($app);
});
