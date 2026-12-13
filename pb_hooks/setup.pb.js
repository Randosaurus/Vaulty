/// <reference path="../pb_data/types.d.ts" />

// First-run setup: as long as no app account exists, the app shows a
// "create your account" screen. Once one account exists, setup is closed for good.

routerAdd("GET", "/api/tresor/setup", (e) => {
  const count = $app.countRecords("users");
  return e.json(200, { needsSetup: count === 0 });
});

routerAdd("POST", "/api/tresor/setup", (e) => {
  if ($app.countRecords("users") > 0) {
    throw new ForbiddenError("Setup is already done.");
  }

  const body = e.requestInfo().body || {};
  const email = String(body.email || "").trim();
  const password = String(body.password || "");
  if (!email || password.length < 10) {
    throw new BadRequestError("Email and a password with at least 10 characters are required.");
  }

  const record = new Record($app.findCollectionByNameOrId("users"));
  record.setEmail(email);
  record.setPassword(password);
  record.setVerified(true);
  $app.save(record);

  return $apis.recordAuthResponse(e, record, "password");
});
