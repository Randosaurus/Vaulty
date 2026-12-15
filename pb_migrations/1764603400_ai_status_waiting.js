/// <reference path="../pb_data/types.d.ts" />

// 14.12.2026 (NEXTSTEPS 1, Schwärzen): a letter marked "streng vertraulich" waits until the owner has marked what
// to black out. Only then may any device read it (pb_hooks/stempel.pb.js). Older app versions never read a letter
// in this state by themselves: for them it is neither unread nor failed.
migrate((app) => {
  const c = app.findCollectionByNameOrId("documents");
  const field = c.fields.getByName("ai_status");
  field.values = ["pending", "processing", "done", "error", "waiting"];
  app.save(c);
}, (app) => {
  // Back only without waiting letters: turned into "pending" they would be read without their black boxes.
  const waiting = app.findRecordsByFilter("documents", "ai_status = 'waiting'", "", 1, 0);
  if (waiting.length) throw new Error("Es warten noch Briefe aufs Schwärzen.");
  const c = app.findCollectionByNameOrId("documents");
  const field = c.fields.getByName("ai_status");
  field.values = ["pending", "processing", "done", "error"];
  app.save(c);
});
