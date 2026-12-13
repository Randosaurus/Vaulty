/// <reference path="../pb_data/types.d.ts" />

// The old single reminder address is gone for good (column and every value ever stored in it).
// Deadline mails go only to deadline_reminder_recipients, the Totmannschalter asks the login address.
migrate((app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.removeByName("reminder_mail");
  app.save(vaults);
}, (app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.add(new Field({ name: "reminder_mail", type: "email" }));
  app.save(vaults);
});
