/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.add(new Field({ name: "mail_recipient", type: "text", max: 62 }));
  app.save(vaults);
}, (app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.removeByName("mail_recipient");
  app.save(vaults);
});
