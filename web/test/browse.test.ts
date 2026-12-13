import { test } from "node:test";
import assert from "node:assert/strict";
import { neighboursIn } from "../src/browse-order.ts";

test("Blättern: Nachbarn in der Reihenfolge der Liste", () => {
  assert.deepEqual(neighboursIn(["a", "b", "c"], "b"), { index: 1, total: 3, prev: "a", next: "c" });
});

test("Blättern: am Anfang und Ende kein Umlauf", () => {
  assert.deepEqual(neighboursIn(["a", "b", "c"], "a"), { index: 0, total: 3, prev: null, next: "b" });
  assert.deepEqual(neighboursIn(["a", "b", "c"], "c"), { index: 2, total: 3, prev: "b", next: null });
});

test("Blättern: Brief nicht in der Liste, leere Liste oder nur ein Brief: keine Pfeile", () => {
  assert.equal(neighboursIn(["a", "b"], "x"), null);
  assert.equal(neighboursIn([], "a"), null);
  assert.equal(neighboursIn(["a"], "a"), null);
});
