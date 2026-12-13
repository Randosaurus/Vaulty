/// <reference path="../pb_data/types.d.ts" />

// Prüfrunde 3, A4: a counter for the owner's own changes to the Notfallmappe. Every change sends the
// counter it was made on; an old tab or another device can no longer silently overwrite newer texts.
// Signs of life and the automatic list do not count (pb_hooks/lib/notfall.js).
migrate((app) => {
  const c = app.findCollectionByNameOrId("notfall");
  c.fields.add(new Field({ name: "stand", type: "number", onlyInt: true, min: 0 }));
  app.save(c);
}, (app) => {
  const c = app.findCollectionByNameOrId("notfall");
  c.fields.removeByName("stand");
  app.save(c);
});
