/// <reference path="../pb_data/types.d.ts" />

// 14.12.2026 (NEXTSTEPS 1, Schwärzen): "streng vertraulich" also readable on the server (owner's decision: the title
// tells more than this mark). The server then keeps such a letter waiting whenever it gets new pages, even from an
// old app version, and a device that cannot open a letter's details still knows not to read it unblacked
// (pb_hooks/stempel.pb.js, web/src/read-letter.ts).
migrate((app) => {
  const c = app.findCollectionByNameOrId("documents");
  c.fields.add(new Field({ name: "confidential", type: "bool" }));
  app.save(c);
}, (app) => {
  const c = app.findCollectionByNameOrId("documents");
  c.fields.removeByName("confidential");
  app.save(c);
});
