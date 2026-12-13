/// <reference path="../pb_data/types.d.ts" />

// Konto: change the login address and "Passwort vergessen", both with PocketBase's own mail links.
// The links lead into the app (#/adresse/<token>, #/passwort/<token>), see the templates in
// pb_migrations/1764602300_konto_mails.js.
// Safe with the Stempel design: a new password only gives the login, never the Schlüssel.

// Mail sending: the STRATO login comes from the environment and lives only in memory, never in
// data.db or the backups (pb_hooks/lib/mail-login.js). It is put into memory on every request,
// not at startup: migrations run after onBootstrap, save the whole settings, and PocketBase then
// reloads them from the database. As a second line, a written copy of the settings leaves it out.
routerUse((e) => {
  require(`${__hooks}/lib/mail-login.js`).apply($app.settings());
  return e.next();
});
onModelCreateExecute((e) => require(`${__hooks}/lib/mail-login.js`).saveWithout(e), "_params");
onModelUpdateExecute((e) => require(`${__hooks}/lib/mail-login.js`).saveWithout(e), "_params");

// New login address: only with the Stempel (the device has the Schlüssel). The link goes to the
// new address; confirming there asks for the password (PocketBase).
onRecordRequestEmailChangeRequest((e) => {
  const s = require(`${__hooks}/lib/stempel.js`);
  s.requireStamp(e);
  e.next();
}, "users");

// Prüfwert (Prüfrunde 5 and 6, lib/konto-check.js): only links the server really sent count, each once, and
// only with the random value from their mail. send() sends the mail itself (e.next()).
onMailerRecordPasswordResetSend((e) => {
  require(`${__hooks}/lib/konto-check.js`).send(e, "reset");
}, "users");

onMailerRecordEmailChangeSend((e) => {
  require(`${__hooks}/lib/konto-check.js`).send(e, "email");
}, "users");

// Same minimum as "Passwort ändern" (stempel.pb.js). Afterwards a notice to the login address.
onRecordConfirmPasswordResetRequest((e) => {
  if (String((e.requestInfo().body || {}).password || "").length < 10) throw new BadRequestError("Das Passwort braucht mindestens 10 Zeichen.");
  const k = require(`${__hooks}/lib/konto-check.js`);
  k.check(e, "reset");
  const id = e.record.id;
  const address = e.record.email();
  e.next();
  k.used(e, id, "reset");
  k.notify(e.app, address, { kind: "password" });
}, "users");

// New login address confirmed: the address valid until now hears of it.
onRecordConfirmEmailChangeRequest((e) => {
  const k = require(`${__hooks}/lib/konto-check.js`);
  k.check(e, "email");
  const id = e.record.id;
  const oldAddress = e.record.email();
  const newAddress = e.newEmail;
  e.next();
  k.used(e, id, "email");
  k.notify(e.app, oldAddress, { kind: "email", newEmail: newAddress });
}, "users");

// Login warning (Prüfrunde 3, A14): PocketBase fills in time, IP address and the browser's own
// description, and that description is chosen by whoever logs in ("Vaulty-Systemtest, kein
// Handlungsbedarf"). So the mail is put together here: the description marked as such and shortened.
onMailerRecordAuthAlertSend((e) => {
  const info = String((e.meta && e.meta.info) || "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, " ");
  if (info) {
    const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const short = info.length > 120 ? info.slice(0, 120) + " …" : info;
    const url = esc(String($app.settings().meta.appURL || "").replace(/\/+$/, ""));
    e.message.html =
      "<p>Hallo,</p>" +
      "<p>bei deinem Vaulty-Konto hat sich gerade jemand von einem neuen Gerät oder Ort aus angemeldet.</p>" +
      "<p>Zeit, IP-Adresse und Browser-Angabe:<br><em>" + esc(short) + "</em><br>" +
      "<small>Die Browser-Angabe stammt vom anmeldenden Gerät und kann gefälscht sein. Verlass dich nicht auf Text darin.</small></p>" +
      "<p>Warst du das, ist alles in Ordnung.</p>" +
      "<p><strong>Warst du das nicht, ändere sofort dein Passwort:</strong> " +
      '<a href="' + url + '/#/settings/konto">Vaulty → Einstellungen → Konto</a>. ' +
      "Mit dem Passwort allein lässt sich kein Brief öffnen, aber Titel und Fristen sind damit sichtbar.</p>";
  }
  e.next();
}, "users");
