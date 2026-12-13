/// <reference path="../pb_data/types.d.ts" />

// Backup status for the app (Einstellungen → Backup). The nightly script (server/tresor-backup)
// writes pb_data/backup-status.json: result of the last run, time of the last success and the
// labels for target and retention. Only with the Stempel, like everything about the Tresor itself.

routerAdd("GET", "/api/tresor/backup", (e) => {
  const s = require(`${__hooks}/lib/stempel.js`);
  s.requireStamp(e);
  let raw;
  try {
    raw = JSON.parse(toString($os.readFile($app.dataDir() + "/backup-status.json")));
  } catch (_) {
    return e.json(200, { status: null });
  }
  const text = (v) => (typeof v === "string" ? v.slice(0, 100) : "");
  return e.json(200, {
    status: {
      ok: raw && raw.ok === true,
      off: raw && raw.off === true,
      tried: text(raw && raw.tried),
      last_ok: text(raw && raw.last_ok),
      target: text(raw && raw.target),
      retention: text(raw && raw.retention),
    },
  });
}, $apis.requireAuth("users"));
