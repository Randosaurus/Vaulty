/// <reference path="../pb_data/types.d.ts" />

// Prüfrunde 2, C8: PocketBase warns by mail when the account logs in from a new device or place
// ({ALERT_INFO} = time, IP address and browser). Same warning, in German and with a Vaulty link.
migrate((app) => {
  const users = app.findCollectionByNameOrId("users");
  users.authAlert.enabled = true;
  users.authAlert.emailTemplate.subject = "Vaulty: Anmeldung von einem neuen Gerät";
  users.authAlert.emailTemplate.body =
    "<p>Hallo,</p>" +
    "<p>bei deinem Vaulty-Konto hat sich gerade jemand von einem neuen Gerät oder Ort aus angemeldet:</p>" +
    "<p><em>{ALERT_INFO}</em></p>" +
    "<p>Warst du das, ist alles in Ordnung.</p>" +
    "<p><strong>Warst du das nicht, ändere sofort dein Passwort:</strong> " +
    '<a href="{APP_URL}/#/settings/konto">Vaulty → Einstellungen → Konto</a>. ' +
    "Mit dem Passwort allein lässt sich kein Brief öffnen, aber Titel und Fristen sind damit sichtbar.</p>";
  app.save(users);
}, (app) => {
  const users = app.findCollectionByNameOrId("users");
  users.authAlert.emailTemplate.subject = "Login from a new location";
  users.authAlert.emailTemplate.body =
    "<p>Hello,</p>\n<p>We noticed a login to your {APP_NAME} account from a new location:</p>\n<p><em>{ALERT_INFO}</em></p>\n" +
    "<p><strong>If this wasn't you, you should immediately change your {APP_NAME} account password to revoke access from all other locations.</strong></p>\n" +
    "<p>If this was you, you may disregard this email.</p>\n<p>\n  Thanks,<br/>\n  {APP_NAME} team\n</p>";
  app.save(users);
});
