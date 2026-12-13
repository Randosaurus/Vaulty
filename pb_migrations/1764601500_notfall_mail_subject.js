/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  const collection = app.findCollectionByNameOrId("notfall");
  collection.fields.add(new Field({ name: "mail_subject", type: "text", max: 200 }));
  app.save(collection);
}, (app) => {
  const collection = app.findCollectionByNameOrId("notfall");
  collection.fields.removeByName("mail_subject");
  app.save(collection);
});
