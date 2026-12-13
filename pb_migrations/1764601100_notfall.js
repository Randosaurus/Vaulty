/// <reference path="../pb_data/types.d.ts" />

// Notfall-Mappe and Totmannschalter (ENTSCHEIDUNGEN.md, "Notfall").
// The Mappe is readable for the server (it mails it to the Vertrauenspersonen), but not via the
// normal API: all rules are closed. The app reads and writes it only through /api/tresor/notfall,
// which needs the Stempel (pb_hooks/notfall.pb.js). So the password alone shows nothing of it.
// zuletzt_da (last sign of life) and test_bis are set by the server only.
// server/tresor-totmann sends the questions and, in the end, the Mappe.
migrate((app) => {
  const users = app.findCollectionByNameOrId("users");
  const notfall = new Collection({
    type: "base",
    name: "notfall",
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { name: "owner", type: "relation", required: true, collectionId: users.id, cascadeDelete: true, maxSelect: 1 },
      { name: "aktiv", type: "bool" },
      { name: "name", type: "text", max: 80 },
      { name: "personen", type: "json", maxSize: 4096 },
      { name: "anweisungen", type: "text", max: 20000 },
      { name: "liste", type: "text", max: 30000 },
      { name: "testmodus", type: "bool" },
      { name: "test_mail", type: "email" },
      { name: "test_bis", type: "date" },
      { name: "zuletzt_da", type: "date" },
      { name: "created", type: "autodate", onCreate: true, onUpdate: false },
      { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
    ],
    indexes: ["CREATE UNIQUE INDEX idx_notfall_owner ON notfall (owner)"],
  });
  app.save(notfall);
}, (app) => {
  app.delete(app.findCollectionByNameOrId("notfall"));
});
