/// <reference path="../pb_data/types.d.ts" />

// 1. Stempel-Hash fixed after confirmation: the old one-time way for vaults from before the
//    Stempel ("set it once when it is empty") is gone (also in pb_hooks/stempel.pb.js).
// 2. The CSP report brake (20 per minute) is back: 1764602300 rewrote the whole list without it.
//    From now on migrations only ADD missing brakes (addBrake below) instead of replacing the list.
migrate((app) => {
  const own = "@request.auth.id != '' && owner = @request.auth.id";
  const keepOwner = "(@request.body.owner:isset = false || @request.body.owner = @request.auth.id)";
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.updateRule =
    own + " && " + keepOwner +
    " && (confirmed = false || (@request.body.confirmed:isset = false && @request.body.proof_hash:isset = false))";
  app.save(vaults);

  const settings = app.settings();
  const rules = JSON.parse(JSON.stringify(settings.rateLimits.rules || []));
  const addBrake = (rule) => {
    if (rules.some((r) => r.label === rule.label)) return;
    // before the general "/api/" brake, like the other specific ones
    const general = rules.findIndex((r) => r.label === "/api/");
    rules.splice(general < 0 ? rules.length : general, 0, rule);
  };
  addBrake({ label: "POST /api/tresor/csp-report", audience: "", duration: 60, maxRequests: 20 });
  unmarshal({ rateLimits: { enabled: true, rules: rules } }, settings);
  app.save(settings);
}, (app) => {
  const own = "@request.auth.id != '' && owner = @request.auth.id";
  const keepOwner = "(@request.body.owner:isset = false || @request.body.owner = @request.auth.id)";
  const vaults = app.findCollectionByNameOrId("vaults");
  vaults.updateRule =
    own + " && " + keepOwner +
    " && (confirmed = false || (@request.body.confirmed:isset = false" +
    " && (@request.body.proof_hash:isset = false || proof_hash = '')))";
  app.save(vaults);
});
