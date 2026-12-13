/// <reference path="../pb_data/types.d.ts" />

migrate((app) => {
  const { cleanList } = require(`${__hooks}/lib/notfall-list.js`);
  for (const record of app.findAllRecords("notfall")) {
    const stored = record.getString("liste");
    const cleaned = cleanList(stored);
    if (cleaned !== stored) {
      // Changing only the derived list keeps the last sign of life and test state intact.
      app.db().newQuery("UPDATE notfall SET liste = {:liste} WHERE id = {:id}")
        .bind({ id: record.id, liste: cleaned }).execute();
    }
  }
});
