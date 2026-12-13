/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.add(new Field({ name: "mail_senders", type: "json", maxSize: 65536 }));
  app.save(vaults);
  app.db().newQuery("UPDATE vaults SET mail_senders = json_array(mail_sender) WHERE mail_sender != ''").execute();
}, (app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.removeByName("mail_senders");
  app.save(vaults);
});
