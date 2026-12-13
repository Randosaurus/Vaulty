/// <reference path="../pb_data/types.d.ts" />

// 10.12.2026: the owner's own instructions for the AI may now hold 4000 characters instead of 2000
// (web/src/ai.ts, MAX_AI_NOTES). Locked and encoded, 4000 characters with many umlauts or special signs
// can come close to 16 KB, so the field gets room for 32 KB.
migrate((app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  const field = vaults.fields.getByName("ai_notes");
  field.maxSize = 32768;
  app.save(vaults);
}, (app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  const field = vaults.fields.getByName("ai_notes");
  field.maxSize = 16384;
  app.save(vaults);
});
