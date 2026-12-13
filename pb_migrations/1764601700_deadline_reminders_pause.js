/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.add(new Field({ name: "deadline_reminders_paused", type: "bool" }));
  app.save(vaults);
}, (app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.removeByName("deadline_reminders_paused");
  app.save(vaults);
});
