// Tests for hidden pages (web/src/hidden-pages.ts, NEXTSTEPS 7): the stored list and cutting hidden pages
// out of a PDF before the AI reads it (web/src/ai-limits.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { pageKey, attachmentKey, cleanKeys, setKey, hiddenIndices, shownIndices, pagesWord } from "../src/hidden-pages.ts";
import { emptyMeta } from "../src/letter.ts";

test("Hidden pages: a new letter has none, and all its attachments closed", () => {
  assert.deepEqual(emptyMeta().hidden_pages, []);
  assert.deepEqual(emptyMeta().open_attachments, []);
});

test("Open attachments: key per stored mail and part, open and close again", () => {
  let list = setKey([], attachmentKey(0, 1), true);
  list = setKey(list, attachmentKey(0, 2), true);
  assert.deepEqual(list, ["0:1", "0:2"]);
  assert.deepEqual(setKey(list, "0:1", false), ["0:2"]);
  assert.deepEqual(cleanKeys([...list, "0:a1"]), list);
});

test("Hidden pages: key per stored file and page, hide and show again", () => {
  assert.equal(pageKey(0, 1), "0:1");
  let list = setKey([], pageKey(2, 5), true);
  list = setKey(list, pageKey(0, 1), true);
  list = setKey(list, pageKey(0, 1), true); // twice hidden = once
  assert.deepEqual(list, ["2:5", "0:1"]);
  assert.deepEqual(setKey(list, "2:5", false), ["0:1"]);
  assert.deepEqual(setKey(list, "9:9", false), list); // showing a page that is not hidden changes nothing
});

test("Hidden pages: a damaged or older list is cleaned when the letter is opened", () => {
  assert.deepEqual(cleanKeys(undefined), []);
  assert.deepEqual(cleanKeys("0:1"), []);
  assert.deepEqual(cleanKeys(["0:1", "0:1", 3, "x", "1:2:3", "-1:2", "1:2"]), ["0:1", "1:2"]);
});

test("Hidden pages: 0-based indices of one stored file, the pages still shown", () => {
  const list = ["1:3", "0:2", "1:1", "11:4"];
  assert.deepEqual(hiddenIndices(list, 1), [0, 2]); // "11:4" belongs to file 11, not 1
  assert.deepEqual(hiddenIndices(list, 11), [3]);
  assert.deepEqual(hiddenIndices(list, 5), []);
  assert.deepEqual(shownIndices(5, [0, 2]), [1, 3, 4]);
  assert.deepEqual(shownIndices(2, [0, 1]), []);
});

test("Hidden pages: button text", () => {
  assert.equal(pagesWord(1), "1 Seite");
  assert.equal(pagesWord(3), "3 Seiten");
});

test("PDF for the AI: hidden pages are cut out before the 20-page limit", async () => {
  const { PDFDocument } = await import("@cantoo/pdf-lib");
  const { firstPdfPages, AI_MAX_PDF_PAGES } = await import("../src/ai-limits.ts");
  // page i is 100 + i points wide, so the pages that are left can be told apart
  const make = async (n: number) => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < n; i++) doc.addPage([100 + i, 200]);
    return new Uint8Array(await doc.save());
  };
  const widths = async (bytes: Uint8Array) =>
    (await PDFDocument.load(bytes)).getPages().map((p) => Math.round(p.getWidth()) - 100);

  const short = (await firstPdfPages(await make(4), [1, 3]))!;
  assert.equal(short.total, 2);
  assert.deepEqual(await widths(short.bytes), [0, 2]);

  // 25 pages, the first 10 hidden: the AI gets pages 11 to 25 (15 pages, under the limit)
  const long = (await firstPdfPages(await make(25), [...Array(10).keys()]))!;
  assert.equal(long.total, 15);
  assert.deepEqual(await widths(long.bytes), [...Array(15).keys()].map((i) => i + 10));

  // 30 pages, one hidden: 29 left, only the first 20 of them go to the AI
  const cut = (await firstPdfPages(await make(30), [0]))!;
  assert.equal(cut.total, 29);
  assert.equal((await widths(cut.bytes)).length, AI_MAX_PDF_PAGES);
  assert.equal((await widths(cut.bytes))[0], 1);

  // all pages hidden: nothing to read, but no error either
  const none = (await firstPdfPages(await make(2), [0, 1]))!;
  assert.equal(none.total, 0);
  assert.equal(none.bytes.length, 0);
});
