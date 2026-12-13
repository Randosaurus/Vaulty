/// <reference path="../pb_data/types.d.ts" />

// 12.12.2026 (Prüfrunde 5, Fund 6): hash of the last link the server sent for "Passwort vergessen" and for
// "Anmeldeadresse ändern" (pb_hooks/lib/konto-check.js). Hidden: never in an answer, and no request may set them
// (stempel.pb.js lets an account change only the password).
migrate((app) => {
  const users = app.findCollectionByNameOrId("users");
  users.fields.add(new Field({ name: "reset_check", type: "text", hidden: true, max: 64 }));
  users.fields.add(new Field({ name: "email_check", type: "text", hidden: true, max: 64 }));
  app.save(users);
}, (app) => {
  const users = app.findCollectionByNameOrId("users");
  users.fields.removeByName("reset_check");
  users.fields.removeByName("email_check");
  app.save(users);
});
