/// <reference path="../pb_data/types.d.ts" />

// Freigabe per QR (Stück 3): a device without the Schlüssel asks, a device with it answers with a
// copy locked for the asking device's one-time key. Closed to the normal API; the app uses
// /api/tresor/freigabe (pb_hooks/freigabe.pb.js). Requests live 3 minutes and are used once.
migrate((app) => {
  const users = app.findCollectionByNameOrId("users");
  const freigaben = new Collection({
    type: "base",
    name: "freigaben",
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { name: "owner", type: "relation", required: true, collectionId: users.id, cascadeDelete: true, maxSelect: 1 },
      { name: "name", type: "text", max: 40 },
      { name: "expires", type: "number" },
      { name: "wrap", type: "json", maxSize: 1024 },
      { name: "created", type: "autodate", onCreate: true, onUpdate: false },
    ],
    indexes: ["CREATE INDEX idx_freigaben_owner ON freigaben (owner)"],
  });
  app.save(freigaben);
}, (app) => {
  app.delete(app.findCollectionByNameOrId("freigaben"));
});
