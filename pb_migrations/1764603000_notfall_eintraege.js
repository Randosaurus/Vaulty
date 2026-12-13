/// <reference path="../pb_data/types.d.ts" />

// 08.12.2026: the Notfallmappe list is kept by hand. `eintraege` holds the owner's entries (the server
// writes `liste` from them, pb_hooks/lib/notfall-entries.js); `ausgeblendet` holds the suggestions the
// owner hid, locked with the Schlüssel. The automatic list each owner had becomes their first entries.
migrate((app) => {
  const c = app.findCollectionByNameOrId("notfall");
  c.fields.add(new Field({ name: "eintraege", type: "json", maxSize: 262144 }));
  c.fields.add(new Field({ name: "ausgeblendet", type: "json", maxSize: 65536 }));
  app.save(c);

  const { parseOldList, render } = require(`${__hooks}/lib/notfall-entries.js`);
  const newId = () => $security.randomStringWithAlphabet(15, "abcdefghijklmnopqrstuvwxyz0123456789");
  for (const record of app.findAllRecords("notfall")) {
    const entries = parseOldList(record.getString("liste"), newId);
    // Only these two fields: the last sign of life, the counter and the test state stay as they are.
    app.db().newQuery("UPDATE notfall SET eintraege = {:e}, liste = {:l} WHERE id = {:id}")
      .bind({ id: record.id, e: JSON.stringify(entries), l: render(entries) }).execute();
  }
}, (app) => {
  const c = app.findCollectionByNameOrId("notfall");
  c.fields.removeByName("eintraege");
  c.fields.removeByName("ausgeblendet");
  app.save(c);
});
