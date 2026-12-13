/// <reference path="../pb_data/types.d.ts" />

// Backup: the public age recipient the server locks the nightly box for (see web/src/backup.ts).
// Only the public half is stored; the private half is derived from the Schlüssel on the device.
migrate((app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.add(new Field({ name: "backup_recipient", type: "text", max: 100, pattern: "^age1[02-9ac-hj-np-z]{58}$" }));
  app.save(vaults);
}, (app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.removeByName("backup_recipient");
  app.save(vaults);
});
