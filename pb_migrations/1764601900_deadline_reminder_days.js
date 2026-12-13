/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.add(new Field({ name: "deadline_reminder_days", type: "json", maxSize: 128 }));
  app.save(vaults);
}, (app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.removeByName("deadline_reminder_days");
  app.save(vaults);
});
