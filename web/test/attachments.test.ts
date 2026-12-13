// Tests for reading text attachments (web/src/attachment-text.ts): CSV parsing and the AI text limit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsv, attachmentText, TEXT_ATTACHMENT } from "../src/attachment-text.ts";

const bytes = (s: string) => new Uint8Array(new TextEncoder().encode(s));

test("CSV: semicolon export with quotes, empty cells and line breaks in a field", () => {
  const rows = parseCsv('Datum;Text;Betrag\r\n01.12.2026;"Miete; Dezember";-850,00\n02.12.2026;"Zeile 1\nZeile 2";\n');
  assert.deepEqual(rows, [
    ["Datum", "Text", "Betrag"],
    ["01.12.2026", "Miete; Dezember", "-850,00"],
    ["02.12.2026", "Zeile 1\nZeile 2", ""],
  ]);
});

test("CSV: comma and tab separators, doubled quotes", () => {
  assert.deepEqual(parseCsv('a,b\n"x ""y""",z'), [["a", "b"], ['x "y"', "z"]]);
  assert.deepEqual(parseCsv("a\tb\n1\t2"), [["a", "b"], ["1", "2"]]);
});

test("CSV: row limit for the preview", () => {
  assert.equal(parseCsv("1\n2\n3\n4\n", 2).length, 2);
});

test("Text for the AI is cut at the limit and marked", async () => {
  const text = await attachmentText("vertrag.txt", bytes("x".repeat(100)), 40);
  assert.equal(text, "x".repeat(40) + "\n[… gekürzt]");
  assert.equal(await attachmentText("kurz.md", bytes("# Titel\r\n\r\n\r\n\r\nText"), 1000), "# Titel\n\nText");
});

test("CSV text for the AI: cells separated by tabs", async () => {
  assert.equal(await attachmentText("konto.csv", bytes("Datum;Betrag\n01.12.;-5,00\n"), 1000), "Datum\tBetrag\n01.12.\t-5,00");
});

test("Which attachments count as text", () => {
  for (const name of ["a.txt", "B.MD", "c.csv", "d.docx", "e.xlsx"]) assert.ok(TEXT_ATTACHMENT.test(name), name);
  for (const name of ["a.pptx", "b.pdf", "c.doc", "d.odt"]) assert.ok(!TEXT_ATTACHMENT.test(name), name);
});

test("PDF for the AI: only the first 20 pages, short ones unchanged", async () => {
  const { PDFDocument } = await import("@cantoo/pdf-lib");
  const { firstPdfPages, AI_MAX_PDF_PAGES } = await import("../src/ai-limits.ts");
  const make = async (n: number) => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < n; i++) doc.addPage([200, 200]);
    return new Uint8Array(await doc.save());
  };
  const long = (await firstPdfPages(await make(25)))!;
  assert.equal(long.total, 25);
  assert.equal((await PDFDocument.load(long.bytes)).getPageCount(), AI_MAX_PDF_PAGES);
  const short = await make(3);
  const same = (await firstPdfPages(short))!;
  assert.equal(same.total, 3);
  assert.equal(same.bytes, short);
  const broken = new Uint8Array([1, 2, 3]);
  assert.equal(await firstPdfPages(broken), null); // never sent whole (Prüfrunde 3, A7)
});
