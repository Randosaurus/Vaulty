/// <reference path="../pb_data/types.d.ts" />

// Angriffstest 03.12.2026: with the password alone (no Notfallcode, no device) someone could
// overwrite the Notfall-Kopie, set the vault back to "unconfirmed" (the app would then offer to
// set up a NEW key), swap the backup key or delete devices. Letters stay unreadable, but the
// owner could be locked out. Now:
// - before the Notfallcode probe succeeded: the vault may change freely (setup flow)
// - after that: Notfall-Kopie and "confirmed" are fixed, the backup key can only be set once,
//   only the (locked) OpenAI key may still change
// - devices can be added, never changed or deleted through the API (only via SSH for now)
migrate((app) => {
  const own = "@request.auth.id != '' && owner = @request.auth.id";
  const keepOwner = "(@request.body.owner:isset = false || @request.body.owner = @request.auth.id)";
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.updateRule =
    own + " && " + keepOwner +
    " && (confirmed = false || (@request.body.emergency:isset = false && @request.body.confirmed:isset = false" +
    " && (@request.body.backup_recipient:isset = false || backup_recipient = '')))";
  app.save(vaults);

  const devices = app.findCollectionByNameOrId("devices");
  devices.updateRule = null;
  devices.deleteRule = null;
  app.save(devices);
}, (app) => {
  const own = "@request.auth.id != '' && owner = @request.auth.id";
  const keepOwner = " && (@request.body.owner:isset = false || @request.body.owner = @request.auth.id)";
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.updateRule = own + keepOwner;
  app.save(vaults);
  const devices = app.findCollectionByNameOrId("devices");
  devices.updateRule = own + keepOwner;
  devices.deleteRule = own;
  app.save(devices);
});
