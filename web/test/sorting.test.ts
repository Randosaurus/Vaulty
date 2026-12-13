import { test } from "node:test";
import assert from "node:assert/strict";
import { groupLetters, initial } from "../src/sorting.ts";
import { cleanFolders, cleanName, sameName, ownFolderIds, withFolder, withoutFolder } from "../src/own-folders-pure.ts";

const letters = [
  { title: "Telekom · Handyvertrag", date: "2025-03-12 12:00:00.000Z" },
  { title: "Ärztliche Bescheinigung", date: "2026-01-02 12:00:00.000Z" },
  { title: "1&1 Rechnung", date: "2026-05-01 10:00:00.000Z" },
  { title: "Abschlag Strom", date: "2025-11-30 12:00:00.000Z" },
];

test("Sortieren nach Datum: neueste zuerst, eine Gruppe pro Jahr", () => {
  const groups = groupLetters(letters, "date", (l) => l);
  assert.deepEqual(groups.map((g) => g.label), ["2026", "2025"]);
  assert.deepEqual(groups[0].items.map((l) => l.title), ["1&1 Rechnung", "Ärztliche Bescheinigung"]);
  assert.deepEqual(groups[1].items.map((l) => l.title), ["Abschlag Strom", "Telekom · Handyvertrag"]);
});

test("Sortieren A–Z: Umlaute beim Grundbuchstaben, Zahlen am Ende", () => {
  const groups = groupLetters(letters, "alpha", (l) => l);
  assert.deepEqual(groups.map((g) => g.label), ["A", "T", "#"]);
  assert.deepEqual(groups[0].items.map((l) => l.title), ["Abschlag Strom", "Ärztliche Bescheinigung"]);
  assert.equal(initial("über"), "U");
  assert.equal(initial(""), "#");
});

test("Eigene Ordner: Namen bereinigt, keine doppelten, sortiert", () => {
  assert.equal(cleanName("  Gehalt   2026 "), "Gehalt 2026");
  assert.ok(sameName("gehalt 2026", "Gehalt 2026"));
  const list = cleanFolders([
    { id: "bbbbbbbb", name: "Umzug" },
    { id: "aaaaaaaa", name: "Gehalt 2026" },
    { id: "cccccccc", name: "gehalt 2026" }, // same name
    { id: "BAD", name: "x" }, // bad id
    { id: "dddddddd", name: "  " }, // empty
    "Müll",
  ]);
  assert.deepEqual(list, [{ id: "aaaaaaaa", name: "Gehalt 2026" }, { id: "bbbbbbbb", name: "Umzug" }]);
});

test("Eigene Ordner pro Brief: Liste, alter einzelner Ordner wird übernommen", () => {
  assert.deepEqual(ownFolderIds({}), []);
  assert.deepEqual(ownFolderIds({ own_folder: "umzug026" }), ["umzug026"]);
  assert.deepEqual(ownFolderIds({ own_folder: "" }), []);
  assert.deepEqual(ownFolderIds({ own_folders: ["umzug026", "steuer26"], own_folder: "umzug026" }), ["umzug026", "steuer26"]);
  assert.deepEqual(ownFolderIds({ own_folders: ["umzug026", "kaputt!", 7, "umzug026"] }), ["umzug026"]);
  assert.deepEqual(withFolder(["umzug026"], "steuer26"), ["umzug026", "steuer26"]);
  assert.deepEqual(withFolder(["umzug026"], "umzug026"), ["umzug026"]);
  assert.deepEqual(withoutFolder(["umzug026", "steuer26"], "umzug026"), ["steuer26"]);
});

test("Eigene Ordner: angeheftete stehen oben, der Rest A–Z, nur ein echtes true zählt", () => {
  const list = cleanFolders([
    { id: "aaaaaaaa", name: "Zahnarzt" },
    { id: "bbbbbbbb", name: "Auto", pinned: true },
    { id: "cccccccc", name: "Steuer", pinned: true },
    { id: "dddddddd", name: "Miete", pinned: "ja" },
    { id: "eeeeeeee", name: "Bank", pinned: false },
  ]);
  assert.deepEqual(list.map((f) => f.name), ["Auto", "Steuer", "Bank", "Miete", "Zahnarzt"]);
  assert.deepEqual(list[0], { id: "bbbbbbbb", name: "Auto", pinned: true });
  // not pinned: no field at all, so the stored list stays as before
  assert.deepEqual(list[2], { id: "eeeeeeee", name: "Bank" });
  // stored lists from before pinning existed read as before
  assert.deepEqual(cleanFolders([{ id: "aaaaaaaa", name: "B" }, { id: "bbbbbbbb", name: "A" }]).map((f) => f.name), ["A", "B"]);
});
