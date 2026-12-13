/// <reference path="../pb_data/types.d.ts" />

// With the Stempel (proof of the Schlüssel) two things the 03.12.2026 hardening had to lock away
// become possible again, from the app only (pb_hooks/stempel.pb.js checks the Stempel):
// - Notfallcode tauschen: the Notfall-Kopie may be replaced ("confirmed" stays fixed)
// - Gerät entfernen: devices may be deleted
migrate((app) => {
  const own = "@request.auth.id != '' && owner = @request.auth.id";
  const keepOwner = "(@request.body.owner:isset = false || @request.body.owner = @request.auth.id)";

  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.updateRule =
    own + " && " + keepOwner +
    " && (confirmed = false || (@request.body.confirmed:isset = false" +
    " && (@request.body.proof_hash:isset = false || proof_hash = '')))";
  app.save(vaults);

  const devices = app.findCollectionByNameOrId("devices");
  devices.deleteRule = own;
  app.save(devices);
}, (app) => {
  const own = "@request.auth.id != '' && owner = @request.auth.id";
  const keepOwner = "(@request.body.owner:isset = false || @request.body.owner = @request.auth.id)";
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.updateRule =
    own + " && " + keepOwner +
    " && (confirmed = false || (@request.body.emergency:isset = false && @request.body.confirmed:isset = false" +
    " && (@request.body.proof_hash:isset = false || proof_hash = '')))";
  app.save(vaults);
  const devices = app.findCollectionByNameOrId("devices");
  devices.deleteRule = null;
  app.save(devices);
});
