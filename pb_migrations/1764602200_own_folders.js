/// <reference path="../pb_data/types.d.ts" />

// Eigene Ordner: their names, locked with the Schlüssel (the server never reads them).
// Which letter is in which own folder is part of the letter's locked meta.
migrate((app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.add(new Field({ name: "own_folders", type: "json", maxSize: 20000 }));
  app.save(vaults);
}, (app) => {
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.removeByName("own_folders");
  app.save(vaults);
});
