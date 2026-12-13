/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  const collection = app.findCollectionByNameOrId("notfall");
  collection.fields.add(new Field({ name: "mail_text", type: "text", max: 30000 }));
  collection.fields.add(new Field({ name: "mail_text_custom", type: "bool" }));
  app.save(collection);
}, (app) => {
  const collection = app.findCollectionByNameOrId("notfall");
  collection.fields.removeByName("mail_text");
  collection.fields.removeByName("mail_text_custom");
  app.save(collection);
});
