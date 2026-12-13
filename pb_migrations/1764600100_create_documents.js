/// <reference path="../pb_data/types.d.ts" />

// Letters/documents. Only the fields needed so far; AI fields come in a later migration.
migrate((app) => {
  const users = app.findCollectionByNameOrId("users");
  const ownerOnly = "@request.auth.id != '' && owner = @request.auth.id";

  const documents = new Collection({
    type: "base",
    name: "documents",
    listRule: ownerOnly,
    viewRule: ownerOnly,
    createRule: "@request.auth.id != '' && @request.body.owner = @request.auth.id",
    updateRule: ownerOnly + " && (@request.body.owner:isset = false || @request.body.owner = @request.auth.id)",
    deleteRule: ownerOnly,
    fields: [
      { name: "owner", type: "relation", required: true, collectionId: users.id, cascadeDelete: true, maxSelect: 1 },
      {
        // one file per photographed page, or a single PDF
        name: "pages",
        type: "file",
        required: true,
        maxSelect: 30,
        maxSize: 25 * 1024 * 1024,
        mimeTypes: ["image/jpeg", "image/png", "image/webp", "application/pdf"],
        thumbs: ["320x0"],
        protected: true, // only reachable with a short-lived file token of the owner
      },
      { name: "title", type: "text", max: 300, presentable: true },
      {
        name: "folder",
        type: "select",
        maxSelect: 1,
        values: ["contracts", "insurance", "bank", "salary", "tax", "housing", "health", "ids", "other"],
      },
      { name: "created", type: "autodate", onCreate: true, onUpdate: false },
      { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
    ],
    indexes: ["CREATE INDEX idx_documents_owner ON documents (owner)"],
  });
  app.save(documents);
}, (app) => {
  app.delete(app.findCollectionByNameOrId("documents"));
});
