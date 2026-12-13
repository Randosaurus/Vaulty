/// <reference path="../pb_data/types.d.ts" />

// The owner's own instructions for the AI (titles, sorting), locked with the Schlüssel like the OpenAI key.
// Only the device opens them and sends them to OpenAI together with a letter (web/src/ai.ts).
migrate((app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.add(new Field({ name: "ai_notes", type: "json", maxSize: 16384 }));
  app.save(vaults);
}, (app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.removeByName("ai_notes");
  app.save(vaults);
});
