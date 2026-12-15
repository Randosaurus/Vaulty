/// <reference path="../pb_data/types.d.ts" />

// 15.12.2026 (Schwärzen, Schritt 5): the word in a mail's subject that files the mail "streng vertraulich": it
// waits for its black boxes and marked passages before the AI reads it. Locked with the Schlüssel like the SPLIT
// word: only the device reads it, because only the device imports mail (web/src/mail-import.ts). Empty = off.
migrate((app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.add(new Field({ name: "mail_secret", type: "json", maxSize: 4096 }));
  app.save(vaults);
}, (app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.removeByName("mail_secret");
  app.save(vaults);
});
