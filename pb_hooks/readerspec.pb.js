/// <reference path="../pb_data/types.d.ts" />

// GET /api/tresor/reader-spec
// What the AI is asked to read (schema, system prompt, instruction), for when the device
// calls the AI itself instead of the server. Only for logged-in users. Contains no secrets.
routerAdd(
  "GET",
  "/api/tresor/reader-spec",
  (e) => {
    const reader = require(`${__hooks}/lib/reader.js`);
    return e.json(200, {
      schema: reader.SCHEMA,
      system: reader.SYSTEM_PROMPT,
      instruction: reader.INSTRUCTION,
    });
  },
  $apis.requireAuth("users")
);
