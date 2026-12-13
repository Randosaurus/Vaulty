/// <reference path="../pb_data/types.d.ts" />

// Fields filled by the AI (and editable by hand afterwards).
migrate((app) => {
  const c = app.findCollectionByNameOrId("documents");
  const add = (f) => c.fields.add(new Field(f));

  add({ name: "sender", type: "text", max: 300 });
  add({ name: "doc_date", type: "date" });
  add({ name: "summary", type: "text", max: 2000 });
  // important facts: list of { label: string, value: string }, main thing first
  add({ name: "facts", type: "json", maxSize: 100000 });
  add({ name: "has_codes", type: "bool" });
  add({ name: "deadline", type: "date" });
  add({ name: "deadline_kind", type: "select", maxSelect: 1, values: ["pay", "valid", "cancel"] });
  add({ name: "keywords", type: "text", max: 1000 });
  add({ name: "full_text", type: "text", max: 200000 });
  add({ name: "ai_status", type: "select", maxSelect: 1, values: ["pending", "processing", "done", "error"] });
  add({ name: "ai_error", type: "text", max: 1000 });
  add({ name: "ai_model", type: "text", max: 200 });
  // { durationMs, inputTokens, outputTokens, costUsd } of the last AI run
  add({ name: "ai_meta", type: "json", maxSize: 10000 });

  c.addIndex("idx_documents_deadline", false, "deadline", "");
  app.save(c);
}, (app) => {
  const c = app.findCollectionByNameOrId("documents");
  for (const name of ["sender", "doc_date", "summary", "facts", "has_codes", "deadline", "deadline_kind", "keywords", "full_text", "ai_status", "ai_error", "ai_model", "ai_meta"]) {
    c.fields.removeByName(name);
  }
  c.removeIndex("idx_documents_deadline");
  app.save(c);
});
