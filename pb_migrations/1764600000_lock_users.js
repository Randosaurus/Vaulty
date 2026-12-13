/// <reference path="../pb_data/types.d.ts" />

// Single-user app: nobody can sign up through the API.
// The one account is created once via the first-run setup route (pb_hooks/setup.pb.js).
migrate((app) => {
  const users = app.findCollectionByNameOrId("users");
  users.createRule = null;
  users.deleteRule = null;
  users.listRule = "id = @request.auth.id";
  users.viewRule = "id = @request.auth.id";
  users.updateRule = "id = @request.auth.id";
  app.save(users);
}, (app) => {
  const users = app.findCollectionByNameOrId("users");
  users.createRule = "";
  users.deleteRule = "id = @request.auth.id";
  app.save(users);
});
