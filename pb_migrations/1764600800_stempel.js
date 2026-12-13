/// <reference path="../pb_data/types.d.ts" />

// Prüfrunde 04.12.2026 (pruefberichte/00-auswertung.md): with the password alone nobody may
// change anything any more. Every change needs the "Stempel": a value only a device holding the
// Schlüssel can compute (web/src/vault.ts deriveStamp). The server keeps just its SHA-256
// (vaults.proof_hash) and checks it in pb_hooks/stempel.pb.js.
// - vaults: proof_hash (set once, while empty); backup key may now be replaced (with Stempel)
// - documents: Papierkorb (trashed); final delete only from the Papierkorb
// - devices: plain names only (they end up in the Wachhund mail)
// - users: unused avatar field removed
// - CSP report route: own brake
migrate((app) => {
  const own = "@request.auth.id != '' && owner = @request.auth.id";
  const keepOwner = "(@request.body.owner:isset = false || @request.body.owner = @request.auth.id)";

  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.add(new Field({ name: "proof_hash", type: "text", max: 64, pattern: "^[0-9a-f]{64}$" }));
  vaults.updateRule =
    own + " && " + keepOwner +
    " && (confirmed = false || (@request.body.emergency:isset = false && @request.body.confirmed:isset = false" +
    " && (@request.body.proof_hash:isset = false || proof_hash = '')))";
  app.save(vaults);

  const documents = app.findCollectionByNameOrId("documents");
  documents.fields.add(new Field({ name: "trashed", type: "date" }));
  documents.deleteRule = own + " && trashed != ''";
  app.save(documents);

  const devices = app.findCollectionByNameOrId("devices");
  const name = devices.fields.getByName("name");
  name.max = 40;
  name.pattern = "^[A-Za-z0-9ÄÖÜäöüß -]{1,40}$";
  app.save(devices);

  const users = app.findCollectionByNameOrId("users");
  if (users.fields.getByName("avatar")) users.fields.removeByName("avatar");
  app.save(users);

  const settings = app.settings();
  unmarshal({
    rateLimits: {
      enabled: true,
      excludedIPs: [],
      rules: [
        { label: "*:auth", audience: "", duration: 300, maxRequests: 10 },
        { label: "POST /api/tresor/setup", audience: "", duration: 300, maxRequests: 3 },
        { label: "POST /api/tresor/csp-report", audience: "", duration: 60, maxRequests: 20 },
        { label: "*:create", audience: "", duration: 5, maxRequests: 20 },
        { label: "/api/batch", audience: "", duration: 1, maxRequests: 3 },
        { label: "/api/", audience: "", duration: 10, maxRequests: 300 },
      ],
    },
  }, settings);
  app.save(settings);
}, (app) => {
  const own = "@request.auth.id != '' && owner = @request.auth.id";
  const keepOwner = "(@request.body.owner:isset = false || @request.body.owner = @request.auth.id)";
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.fields.removeByName("proof_hash");
  vaults.updateRule =
    own + " && " + keepOwner +
    " && (confirmed = false || (@request.body.emergency:isset = false && @request.body.confirmed:isset = false" +
    " && (@request.body.backup_recipient:isset = false || backup_recipient = '')))";
  app.save(vaults);

  const documents = app.findCollectionByNameOrId("documents");
  documents.fields.removeByName("trashed");
  documents.deleteRule = own;
  app.save(documents);

  const devices = app.findCollectionByNameOrId("devices");
  const name = devices.fields.getByName("name");
  name.max = 100;
  name.pattern = "";
  app.save(devices);
});
