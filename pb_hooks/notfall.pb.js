/// <reference path="../pb_data/types.d.ts" />

// Notfall-Mappe and Lebenszeichen (Totmannschalter). Everything here needs the Stempel:
// with the password alone the Mappe can neither be read nor changed, and nobody can fake a
// sign of life. The collection itself is closed to the API (pb_migrations/1764601100_notfall.js).
// The time of the last sign of life is always the server's own clock.

routerAdd("GET", "/api/tresor/notfall", (e) => {
  const s = require(`${__hooks}/lib/stempel.js`);
  const n = require(`${__hooks}/lib/notfall.js`);
  s.requireStamp(e);
  return e.json(200, n.toJson(n.find(e.auth.id)));
}, $apis.requireAuth("users"));

routerAdd("POST", "/api/tresor/notfall", (e) => {
  const s = require(`${__hooks}/lib/stempel.js`);
  const n = require(`${__hooks}/lib/notfall.js`);
  s.requireStamp(e);
  const body = e.requestInfo().body || {};
  let result;
  $app.runInTransaction((app) => {
    let record = n.find(e.auth.id, app);
    if (!record) {
      record = new Record(app.findCollectionByNameOrId("notfall"));
      record.set("owner", e.auth.id);
    }
    n.apply(record, body);
    app.save(record);
    result = n.toJson(record);
  });
  return e.json(200, result);
}, $apis.requireAuth("users"));

// Sent by the app every time the Tresor is opened.
routerAdd("POST", "/api/tresor/lebenszeichen", (e) => {
  const s = require(`${__hooks}/lib/stempel.js`);
  const n = require(`${__hooks}/lib/notfall.js`);
  s.requireStamp(e);
  let zuletzt_da = "";
  $app.runInTransaction((app) => {
    const record = n.find(e.auth.id, app);
    if (record) {
      zuletzt_da = n.now();
      record.set("zuletzt_da", zuletzt_da);
      app.save(record);
    }
  });
  return e.json(200, { zuletzt_da });
}, $apis.requireAuth("users"));
