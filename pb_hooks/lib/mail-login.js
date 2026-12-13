/// <reference path="../../pb_data/types.d.ts" />

// Shared code of pb_hooks/konto.pb.js (hook handlers must load it via require).
// The STRATO login comes from the environment (on the server: /etc/tresor-smtp.env, root only)
// and lives only in memory, never in data.db (and so never in the backups).

/** Puts the mail settings from the environment into the running app's settings (memory only). */
function apply(settings) {
  const env = (name) => $os.getenv(name);
  settings.meta.appName = "Vaulty";
  settings.meta.appURL = env("TRESOR_APP_URL") || "http://localhost:8090";
  const host = env("TRESOR_SMTP_HOST");
  if (!host) return;
  settings.smtp.enabled = true;
  settings.smtp.host = host;
  settings.smtp.port = parseInt(env("TRESOR_SMTP_PORT") || "465", 10);
  settings.smtp.username = env("TRESOR_SMTP_USER");
  settings.smtp.password = env("TRESOR_SMTP_PASSWORD");
  settings.smtp.tls = env("TRESOR_SMTP_TLS") !== "false";
  settings.smtp.authMethod = "PLAIN";
  settings.meta.senderName = "Vaulty";
  settings.meta.senderAddress = env("TRESOR_SMTP_USER");
}

/** Writes the settings without the STRATO login (migrations save the whole settings). */
function saveWithout(e) {
  const smtp = e.model.smtp;
  if (!smtp) return e.next();
  smtp.username = "";
  smtp.password = "";
  e.next();
}

module.exports = { apply, saveWithout };
