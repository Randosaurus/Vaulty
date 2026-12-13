/// <reference path="../pb_data/types.d.ts" />

// Mails for "Anmeldeadresse ändern" and "Passwort vergessen": German text, links into the app
// (PocketBase's defaults point to the admin UI, which Caddy blocks).
// Plus brakes, because "Passwort vergessen" works without login: per IP at most 5 reset mails (10 address
// change mails, those need the Stempel anyway) per hour, 10 confirm attempts per 5 minutes.
migrate((app) => {
  const users = app.findCollectionByNameOrId("users");
  users.resetPasswordTemplate.subject = "Vaulty: neues Passwort festlegen";
  users.resetPasswordTemplate.body =
    "<p>Hallo,</p>" +
    "<p>für dein Vaulty-Konto wurde ein neues Passwort angefordert. Über diesen Link legst du es fest (gilt 30 Minuten):</p>" +
    '<p><a href="{APP_URL}/#/passwort/{TOKEN}">Neues Passwort festlegen</a></p>' +
    "<p>Warst du das nicht, ignoriere diese Mail. Dein Passwort bleibt dann unverändert.</p>";
  users.confirmEmailChangeTemplate.subject = "Vaulty: neue Anmeldeadresse bestätigen";
  users.confirmEmailChangeTemplate.body =
    "<p>Hallo,</p>" +
    "<p>diese Adresse soll die neue Anmeldeadresse deines Vaulty-Kontos werden. Bestätige es über diesen Link (gilt 30 Minuten):</p>" +
    '<p><a href="{APP_URL}/#/adresse/{TOKEN}">Neue Anmeldeadresse bestätigen</a></p>' +
    "<p>Warst du das nicht, ignoriere diese Mail. Es ändert sich dann nichts.</p>";
  app.save(users);

  const settings = app.settings();
  unmarshal({
    rateLimits: {
      enabled: true,
      excludedIPs: [],
      rules: [
        { label: "*:auth", audience: "", duration: 300, maxRequests: 10 },
        { label: "POST /api/tresor/setup", audience: "", duration: 300, maxRequests: 3 },
        { label: "*:requestPasswordReset", audience: "", duration: 3600, maxRequests: 5 },
        { label: "*:requestEmailChange", audience: "", duration: 3600, maxRequests: 10 },
        { label: "*:confirmPasswordReset", audience: "", duration: 300, maxRequests: 10 },
        { label: "*:confirmEmailChange", audience: "", duration: 300, maxRequests: 10 },
        { label: "*:create", audience: "", duration: 5, maxRequests: 20 },
        { label: "/api/batch", audience: "", duration: 1, maxRequests: 3 },
        { label: "/api/", audience: "", duration: 10, maxRequests: 300 },
      ],
    },
  }, settings);
  app.save(settings);
}, (app) => {
  const settings = app.settings();
  unmarshal({
    rateLimits: {
      enabled: true,
      excludedIPs: [],
      rules: [
        { label: "*:auth", audience: "", duration: 300, maxRequests: 10 },
        { label: "POST /api/tresor/setup", audience: "", duration: 300, maxRequests: 3 },
        { label: "*:create", audience: "", duration: 5, maxRequests: 20 },
        { label: "/api/batch", audience: "", duration: 1, maxRequests: 3 },
        { label: "/api/", audience: "", duration: 10, maxRequests: 300 },
      ],
    },
  }, settings);
  app.save(settings);
});
