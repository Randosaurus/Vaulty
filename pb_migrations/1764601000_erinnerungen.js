/// <reference path="../pb_data/types.d.ts" />

// Erinnerungs-Mails (server/tresor-erinnerung): where they go. Empty = the login address.
// Changed only from the app with the Stempel (pb_hooks/stempel.pb.js).
migrate((app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.add(new Field({ name: "reminder_mail", type: "email" }));
  app.save(vaults);
}, (app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.removeByName("reminder_mail");
  app.save(vaults);
});
