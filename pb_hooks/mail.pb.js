/// <reference path="../pb_data/types.d.ts" />

onRealtimeConnectRequest((e) => {
  const s = require(`${__hooks}/lib/stempel.js`);
  s.requireStamp(e);
  const owner = e.auth.id;
  const clients = Object.values(e.app.subscriptionsBroker().clients());
  if (clients.filter((client) => client.get("vaultyMailOwner") === owner).length >= 8) {
    throw new ApiError(429, "Zu viele geöffnete Tresor-Ansichten.");
  }
  e.client.set("vaultyMailOwner", owner);
  e.next();
});

onRealtimeSubscribeRequest((e) => {
  const s = require(`${__hooks}/lib/stempel.js`);
  s.requireStamp(e);
  if (e.client.get("vaultyMailOwner") !== e.auth.id || e.subscriptions.some((topic) => topic !== "vaulty-mail")) {
    throw new ForbiddenError("Hier sind nur Mail-Benachrichtigungen verfügbar.");
  }
  e.next();
});

// Local worker only. Caddy never forwards this route, and a private token is required as well.
routerAdd("POST", "/api/tresor/mail-signal/{owner}", (e) => {
  if (e.realIP() !== "127.0.0.1") throw new NotFoundError(); // realIP: behind Caddy the visitor, not Caddy itself
  const owner = e.request.pathValue("owner");
  if (!/^[a-z0-9]{15}$/.test(owner)) throw new NotFoundError();
  let token = "";
  try { token = toString($os.readFile(`${$app.dataDir()}/mail-import/signal-token`)).trim(); } catch (_) {}
  const s = require(`${__hooks}/lib/stempel.js`);
  if (token.length < 32 || !$security.equal(token, s.header(e, "X-Tresor-Mail-Signal") || "")) throw new NotFoundError();
  const message = new SubscriptionMessage({ name: "vaulty-mail", data: "{}" });
  for (const client of Object.values(e.app.subscriptionsBroker().clients())) {
    if (client.get("auth")?.id === owner && client.get("vaultyMailOwner") === owner && client.hasSubscription("vaulty-mail")) {
      client.send(message);
    }
  }
  return e.noContent(204);
});

// Local worker only (Prüfrunde 3, C1): the mail import gets its three settings here (owner, the public
// key mails are locked with, allowed senders) and never opens the database itself. Same token as above.
routerAdd("GET", "/api/tresor/mail-config", (e) => {
  if (e.realIP() !== "127.0.0.1") throw new NotFoundError();
  let token = "";
  try { token = toString($os.readFile(`${$app.dataDir()}/mail-import/signal-token`)).trim(); } catch (_) {}
  const s = require(`${__hooks}/lib/stempel.js`);
  if (token.length < 32 || !$security.equal(token, s.header(e, "X-Tresor-Mail-Signal") || "")) throw new NotFoundError();
  e.response.header().set("Cache-Control", "no-store");
  const rows = $app.findRecordsByFilter("vaults", "confirmed = true && mail_recipient != '' && mail_sender != ''", "", 0, 0);
  if (!rows.length) return e.json(200, { enabled: false });
  if (rows.length !== 1) return e.json(200, { enabled: true, error: "mehrere" });
  const v = rows[0];
  let senders = null;
  try { senders = JSON.parse(toString(v.get("mail_senders"))); } catch (_) { senders = null; }
  return e.json(200, { enabled: true, owner: v.getString("owner"), key: v.getString("mail_recipient"), senders, sender: v.getString("mail_sender") });
});

routerAdd("GET", "/api/tresor/mail", (e) => {
  const s = require(`${__hooks}/lib/stempel.js`);
  s.requireStamp(e);
  e.response.header().set("Cache-Control", "private, no-store");
  const base = `${$app.dataDir()}/mail-import`;
  let address = "";
  let pending = [];
  try { address = toString($os.readFile(base + "/address")).trim(); } catch (_) {}
  try {
    pending = $os.readDir(base + "/" + e.auth.id)
      .map((entry) => entry.name())
      .filter((name) => /^[a-z0-9]{15}\.verified\.age$/.test(name))
      .map((name) => name.slice(0, 15));
  } catch (_) {}
  return e.json(200, { address, pending });
}, $apis.requireAuth("users"));

routerAdd("GET", "/api/tresor/mail/{id}", (e) => {
  const s = require(`${__hooks}/lib/stempel.js`);
  s.requireStamp(e);
  const id = e.request.pathValue("id");
  if (!/^[a-z0-9]{15}$/.test(id)) throw new NotFoundError();
  const base = `${$app.dataDir()}/mail-import/${e.auth.id}`;
  let file;
  try { file = $os.openInRoot(base, id + ".verified.age"); } catch (_) { throw new NotFoundError(); }
  try {
    e.response.header().set("Cache-Control", "private, no-store");
    e.response.header().set("Content-Disposition", 'attachment; filename="mail.age"');
    return e.stream(200, "application/octet-stream", file);
  } finally { file.close(); }
}, $apis.requireAuth("users"));

routerAdd("POST", "/api/tresor/mail/{id}", (e) => {
  const s = require(`${__hooks}/lib/stempel.js`);
  s.requireStamp(e);
  const id = e.request.pathValue("id");
  if (!/^[a-z0-9]{15}$/.test(id)) throw new NotFoundError();
  const doc = $app.findFirstRecordByFilter("documents", "id = {:id} && owner = {:owner}", { id, owner: e.auth.id });
  if (!doc.getStringSlice("pages").length) throw new BadRequestError("Die Mail ist noch nicht abgelegt.");
  const base = `${$app.dataDir()}/mail-import/${e.auth.id}/${id}`;
  // Receipt precedes removing the packet. A failed mailbox deletion must never reimport it.
  $os.writeFile(base + ".done", "", 0o600);
  try { $os.remove(base + ".verified.age"); } catch (_) {
    try { $os.stat(base + ".verified.age"); } catch (_) { return e.noContent(204); }
    throw new ApiError(500, "Die Mail konnte noch nicht aus der Warteschlange entfernt werden.");
  }
  return e.noContent(204);
}, $apis.requireAuth("users"));
