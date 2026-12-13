// Mail links and notices for the account (Prüfrunde 5, Fund 6), used by pb_hooks/konto.pb.js.
//
// Prüfwert: PocketBase signs the links of "Passwort vergessen" and "Anmeldeadresse ändern" with secrets that
// lie in the database. Whoever could read a copy of it could make such links himself, even the very link that is
// on its way (its only changing part is the expiry time, Prüfrunde 6). So the server adds a random value to the
// link in the mail, which stands nowhere else, and keeps only a hash of link and value (hidden fields on the
// account). It takes only that link with that value, once. A newer link of the same kind replaces the older one,
// but only once its mail went out: a failed send leaves the earlier link valid.
//
// Notice: when the login address or the password changes, the address that was valid until then gets a short
// mail, so a change nobody asked for does not go unnoticed.

const FIELDS = { reset: "reset_check", email: "email_check" };
const PAGES = { reset: "passwort", email: "adresse" };

/** Sends the mail (mailer event of PocketBase) with the random value in its link, then keeps the hash. */
function send(e, kind) {
  const token = String((e.meta && e.meta.token) || "");
  if (!token) throw new Error("Kein Link in der Mail.");
  const extra = $security.randomString(40);
  const link = "/#/" + PAGES[kind] + "/" + token + '"';
  const html = String(e.message.html || "");
  if (html.split(link).length !== 2) throw new Error("Link nicht in der Mail.");
  e.message.html = html.replace(link, "/#/" + PAGES[kind] + "/" + token + "/" + extra + '"');
  e.next();
  const record = e.app.findRecordById("users", e.record.id);
  record.set(FIELDS[kind], $security.sha256(token + "/" + extra));
  e.app.save(record);
}

/** Refuses a link the server did not send, one without its random value, or one already used. */
function check(e, kind) {
  const body = e.requestInfo().body || {};
  const got = $security.sha256(String(body.token || "") + "/" + String(body.check || ""));
  const want = e.record ? e.record.getString(FIELDS[kind]) : "";
  if (!want || !$security.equal(want, got)) {
    throw new BadRequestError("Link abgelaufen. Bitte neu anfordern.");
  }
}

/** After the link was used: it cannot be used again. */
function used(e, id, kind) {
  const record = e.app.findRecordById("users", id);
  record.set(FIELDS[kind], "");
  e.app.save(record);
}

const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A short notice to `to`. A failure is written to the log and never undoes the change itself. */
function notify(app, to, what) {
  try {
    const settings = app.settings();
    const url = esc(String(settings.meta.appURL || "").replace(/\/+$/, ""));
    let subject;
    let html;
    if (what.kind === "email") {
      subject = "Vaulty: Anmeldeadresse geändert";
      html =
        "<p>Hallo,</p>" +
        "<p>die Anmeldeadresse deines Vaulty-Kontos wurde gerade geändert auf <strong>" + esc(what.newEmail) + "</strong>. " +
        "Mails von Vaulty gehen ab jetzt dorthin, diese ist die letzte an diese Adresse.</p>" +
        "<p>Warst du das, ist alles in Ordnung.</p>" +
        "<p><strong>Warst du das nicht,</strong> hat jemand dein Konto übernommen. Deine Briefe bleiben verschlossen, " +
        "denn dafür braucht es deinen Schlüssel. Das Konto selbst lässt sich dann nur noch direkt am Server zurückholen.</p>";
    } else {
      subject = "Vaulty: Passwort geändert";
      html =
        "<p>Hallo,</p>" +
        "<p>das Passwort deines Vaulty-Kontos wurde gerade geändert.</p>" +
        "<p>Warst du das, ist alles in Ordnung.</p>" +
        "<p><strong>Warst du das nicht,</strong> setze sofort ein neues Passwort: auf der Anmeldeseite unter " +
        '„Passwort vergessen“ (<a href="' + url + '/">' + url + "</a>). " +
        "Deine Briefe bleiben verschlossen, denn dafür braucht es deinen Schlüssel.</p>";
    }
    const message = new MailerMessage({
      from: { address: settings.meta.senderAddress, name: settings.meta.senderName },
      to: [{ address: to }],
      subject: subject,
      html: html,
    });
    app.newMailClient().send(message);
  } catch (err) {
    app.logger().error("Hinweis-Mail ging nicht raus", "kind", what.kind, "error", String(err));
  }
}

module.exports = { send, check, used, notify };
