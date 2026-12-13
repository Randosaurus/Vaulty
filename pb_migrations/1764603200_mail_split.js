/// <reference path="../pb_data/types.d.ts" />

// 10.12.2026 (NEXTSTEPS 9): the word in a mail's subject that makes the mail import file every attachment as a
// letter of its own (default "SPLIT"). Locked with the Schlüssel like the AI notes: only the device reads it,
// because only the device imports mail (web/src/mail-import.ts).
migrate((app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.add(new Field({ name: "mail_split", type: "json", maxSize: 4096 }));
  app.save(vaults);
}, (app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.removeByName("mail_split");
  app.save(vaults);
});
