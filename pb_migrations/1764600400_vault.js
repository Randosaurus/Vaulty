/// <reference path="../pb_data/types.d.ts" />

// Encryption, part 1 (Bauplan Stück 1 der Verschlüsselung).
// The server only ever stores locked copies of the user's key:
// - vaults:  one per user, holds the copy locked with the Notfallcode (`emergency`)
//            and whether the Notfallcode probe succeeded (`confirmed`).
// - devices: one per device passkey, holds the copy locked with that passkey (`wrap`).
// The key itself never reaches the server. Format details: web/src/vault.ts.
migrate((app) => {
  const users = app.findCollectionByNameOrId("users");
  const own = "@request.auth.id != '' && owner = @request.auth.id";
  const createOwn = "@request.auth.id != '' && @request.body.owner = @request.auth.id";
  const keepOwner = " && (@request.body.owner:isset = false || @request.body.owner = @request.auth.id)";

  const vaults = new Collection({
    type: "base",
    name: "vaults",
    listRule: own,
    viewRule: own,
    createRule: createOwn,
    updateRule: own + keepOwner,
    deleteRule: null, // never via the API: losing this record would lock the user out
    fields: [
      { name: "owner", type: "relation", required: true, collectionId: users.id, cascadeDelete: true, maxSelect: 1 },
      { name: "emergency", type: "json", required: true, maxSize: 4096 },
      { name: "confirmed", type: "bool" },
      { name: "created", type: "autodate", onCreate: true, onUpdate: false },
      { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
    ],
    indexes: ["CREATE UNIQUE INDEX idx_vaults_owner ON vaults (owner)"],
  });
  app.save(vaults);

  const devices = new Collection({
    type: "base",
    name: "devices",
    listRule: own,
    viewRule: own,
    createRule: createOwn,
    updateRule: own + keepOwner,
    deleteRule: own,
    fields: [
      { name: "owner", type: "relation", required: true, collectionId: users.id, cascadeDelete: true, maxSelect: 1 },
      { name: "name", type: "text", required: true, max: 100 },
      { name: "credential_id", type: "text", required: true, max: 1024 },
      { name: "prf_salt", type: "text", required: true, max: 200 },
      { name: "wrap", type: "json", required: true, maxSize: 4096 },
      { name: "created", type: "autodate", onCreate: true, onUpdate: false },
      { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
    ],
    indexes: [
      "CREATE INDEX idx_devices_owner ON devices (owner)",
      "CREATE UNIQUE INDEX idx_devices_credential ON devices (credential_id)",
    ],
  });
  app.save(devices);

  // Stay logged in for 30 days; the passkey still has to open the key on every app start.
  users.authToken.duration = 30 * 24 * 60 * 60;
  app.save(users);
}, (app) => {
  app.delete(app.findCollectionByNameOrId("devices"));
  app.delete(app.findCollectionByNameOrId("vaults"));
  const users = app.findCollectionByNameOrId("users");
  users.authToken.duration = 7 * 24 * 60 * 60;
  app.save(users);
});
