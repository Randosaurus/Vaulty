/// <reference path="../pb_data/types.d.ts" />

// The STRATO login must only live in memory (pb_hooks/konto.pb.js). Earlier migrations saved the
// whole settings while it was already set, so it ended up in data.db and in the backups.
// Remove the stored copy; the running app keeps its copy in memory.
migrate((app) => {
  const settings = app.settings();
  const user = settings.smtp.username;
  const password = settings.smtp.password;
  settings.smtp.username = "";
  settings.smtp.password = "";
  try {
    app.save(settings);
  } finally {
    settings.smtp.username = user;
    settings.smtp.password = password;
  }
}, () => {
  // nothing to restore
});
