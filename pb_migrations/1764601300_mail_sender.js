/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.add(new Field({ name: "mail_sender", type: "email" }));
  app.save(vaults);
}, (app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.removeByName("mail_sender");
  app.save(vaults);
});
