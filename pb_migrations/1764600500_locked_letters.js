/// <reference path="../pb_data/types.d.ts" />

// Encryption, part 2 (Stück 2): letters are locked on the device.
// The server keeps only what it may read: title and deadline (for reminder mails).
// Everything else moves into `meta` (locked JSON), pages become locked files
// ("TRESOR" header, see web/src/vault.ts), and each letter has its own key (`key_wrap`,
// locked with the user's Schlüssel). Plain uploads are refused (octet-stream only).
// Existing unlocked letters lose their details; they are test data only (no real letters yet).
migrate((app) => {
  const c = app.findCollectionByNameOrId("documents");
  for (const name of ["folder", "sender", "doc_date", "summary", "facts", "has_codes", "deadline_kind", "keywords", "full_text", "ai_model", "ai_meta"]) {
    c.fields.removeByName(name);
  }
  c.fields.add(new Field({ name: "key_wrap", type: "json", required: true, maxSize: 2048 }));
  c.fields.add(new Field({ name: "meta", type: "json", required: true, maxSize: 1000000 }));

  const pages = c.fields.getByName("pages");
  pages.mimeTypes = ["application/octet-stream"];
  pages.thumbs = [];
  pages.maxSize = 30 * 1024 * 1024;
  app.save(c);

  // The OpenAI key, locked with the Schlüssel (set in the app's settings).
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.add(new Field({ name: "ai_key", type: "json", maxSize: 4096 }));
  app.save(vaults);
}, (app) => {
  const c = app.findCollectionByNameOrId("documents");
  c.fields.removeByName("key_wrap");
  c.fields.removeByName("meta");
  const add = (f) => c.fields.add(new Field(f));
  add({ name: "folder", type: "select", maxSelect: 1, values: ["contracts", "insurance", "bank", "salary", "tax", "housing", "health", "ids", "other"] });
  add({ name: "sender", type: "text", max: 300 });
  add({ name: "doc_date", type: "date" });
  add({ name: "summary", type: "text", max: 2000 });
  add({ name: "facts", type: "json", maxSize: 100000 });
  add({ name: "has_codes", type: "bool" });
  add({ name: "deadline_kind", type: "select", maxSelect: 1, values: ["pay", "valid", "cancel"] });
  add({ name: "keywords", type: "text", max: 1000 });
  add({ name: "full_text", type: "text", max: 200000 });
  add({ name: "ai_model", type: "text", max: 200 });
  add({ name: "ai_meta", type: "json", maxSize: 10000 });
  const pages = c.fields.getByName("pages");
  pages.mimeTypes = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
  pages.thumbs = ["320x0"];
  pages.maxSize = 25 * 1024 * 1024;
  app.save(c);

  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.removeByName("ai_key");
  app.save(vaults);
});
