// Excel attachments are read cell by cell without filling gaps (web/src/xlsx-read.ts, xml-scan.ts), and the
// files the testers of Prüfrunde 5 built no longer cost time or memory.
import { test } from "node:test";
import assert from "node:assert/strict";
import { zipSync } from "fflate";
import { attachmentText, officeBytes, officeFiles, TABLE_CUT } from "../src/attachment-text.ts";
import { readWorkbook, sheetGrid, excelDate, resolvePath, columnName, MAX_CELLS } from "../src/xlsx-read.ts";
import { scanXml } from "../src/xml-scan.ts";
import { safeTree } from "../src/safe-tree.ts";

const bytes = (s: string) => new Uint8Array(new TextEncoder().encode(s));
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** A workbook as Excel writes it; `sheets` are the sheetData contents. */
function workbook(sheets: Record<string, string>, extra: Record<string, Uint8Array> = {}): Record<string, Uint8Array> {
  const names = Object.keys(sheets);
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": bytes("<Types/>"),
    "_rels/.rels": bytes(`<Relationships><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": bytes(`<workbook xmlns:r="${REL}"><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": bytes(`<Relationships>${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}` +
      `<Relationship Id="rS" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rT" Type="${REL}/styles" Target="styles.xml"/></Relationships>`),
    "xl/sharedStrings.xml": bytes('<sst><si><t>Rechnung</t></si><si><r><t>fe</t></r><r><t xml:space="preserve">tt &amp; gut</t></r></si></sst>'),
    "xl/styles.xml": bytes('<styleSheet><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy;@"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs>' +
      '<cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="4"/></cellXfs></styleSheet>'),
    ...extra,
  };
  names.forEach((n, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = bytes(`<?xml version="1.0"?><worksheet><sheetData>${sheets[n]}</sheetData></worksheet>`); });
  return files;
}
const xlsx = (files: Record<string, Uint8Array>) => new Uint8Array(zipSync(files));

test("Excel: shared and inline texts, numbers, dates, yes/no, several sheets", async () => {
  const file = xlsx(workbook({
    Konto: '<row r="1" spans="1:3"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>' +
      '<row r="2"><c r="A2" s="1"><v>46086</v></c><c r="B2" s="3"><v>-850.5</v></c><c r="C2" s="2"><v>46087</v></c></row>' +
      '<row r="4"><c r="A4" t="inlineStr"><is><t>Miete</t><rPh><t>みつ</t></rPh></is></c><c r="B4" t="b"><v>1</v></c></row>',
    Leer: "",
    Zwei: '<x:row r="1"><x:c r="B1"><x:v>7</x:v></x:c></x:row>',
  }));
  const text = await attachmentText("konto.xlsx", file, 10_000);
  assert.equal(text, "Tabellenblatt Konto:\nRechnung\t\tfett & gut\n5.3.2026\t-850.5\t6.3.2026\nMiete\tWAHR\n\nTabellenblatt Leer:\n\nTabellenblatt Zwei:\n\t7");
  const book = readWorkbook(await officeFiles(file));
  assert.deepEqual(book.sheets.map((s) => s.name), ["Konto", "Leer", "Zwei"]);
  assert.deepEqual(sheetGrid(book.sheets[0], 200, 40).rows, [["Rechnung", "", "fett & gut"], ["5.3.2026", "-850.5", "6.3.2026"], ["", "", ""], ["Miete", "WAHR", ""]]);
});

test("Excel: dates in the 1904 system, link paths", () => {
  assert.equal(excelDate(46086), "5.3.2026");
  assert.equal(excelDate(46086 - 1462, true), "5.3.2026");
  assert.equal(resolvePath("xl/workbook.xml", "worksheets/sheet1.xml"), "xl/worksheets/sheet1.xml");
  assert.equal(resolvePath("xl/workbook.xml", "/xl/daten/blatt.xml"), "xl/daten/blatt.xml");
  assert.equal(resolvePath("xl/workbook.xml", "../andere/x.xml"), "andere/x.xml");
});

test("Excel: two far-apart cells are two cells, not billions (Prüfrunde 3, A8)", async () => {
  const file = xlsx(workbook({ A: '<row r="1"><c r="A1"><v>1</v></c></row><row r="1048576"><c r="XFD1048576"><v>2</v></c></row>' }));
  const started = performance.now();
  const book = readWorkbook(await officeFiles(file));
  assert.equal(book.sheets[0].rows.length, 2);
  const grid = sheetGrid(book.sheets[0], 200, 40);
  assert.equal(grid.rows.length, 200);
  assert.ok(grid.cut);
  assert.equal(await attachmentText("weit.xlsx", file, 1000), "Tabellenblatt A:\n1\nXFD: 2");
  assert.ok(performance.now() - started < 500, "took " + (performance.now() - started));
});

test("Excel: values stay under their heading, far columns are named (Prüfrunde 6)", async () => {
  const s = (ref: string, t: string) => `<c r="${ref}" t="inlineStr"><is><t>${t}</t></is></c>`;
  const file = xlsx(workbook({
    Konto: `<row r="1">${s("A1", "Datum")}${s("J1", "Betrag")}</row>` +
      `<row r="2">${s("A2", "1.1.")}${s("D2", "Miete")}<c r="J2"><v>2500</v></c></row>` +
      '<row r="3"><c r="A3"><v>1</v></c><c r="AF3"><v>2</v></c><c r="AG3"><v>3</v></c><c r="BZ3"><v>4</v></c></row>' +
      '<row r="4"><c r="A4"><v>1</v></c><c r="AE4"><v>2</v></c></row>',
  }));
  assert.equal(await attachmentText("konto.xlsx", file, 10_000),
    "Tabellenblatt Konto:\nDatum" + "\t".repeat(9) + "Betrag\n1.1.\t\t\tMiete" + "\t".repeat(6) + "2500\n1\tAF: 2\t3\tBZ: 4\n1" + "\t".repeat(30) + "2");
  assert.deepEqual([1, 26, 27, 52, 53, 16384].map(columnName), ["A", "Z", "AA", "AZ", "BA", "XFD"]);
});

test("Excel: a workbook read only in part says so (Prüfrunde 6)", async () => {
  const sheets: Record<string, string> = {};
  for (let i = 1; i <= 101; i++) sheets[`B${i}`] = `<row r="1"><c r="A1"><v>${i}</v></c></row>`;
  const text = await attachmentText("viele.xlsx", xlsx(workbook(sheets)), 100_000);
  assert.ok(text.includes("Tabellenblatt B100:\n100"));
  assert.ok(!text.includes("B101"));
  assert.ok(text.endsWith("\n" + TABLE_CUT));
  const whole = await attachmentText("wenige.xlsx", xlsx(workbook({ A: '<row r="1"><c r="A1"><v>1</v></c></row>' })), 1000);
  assert.ok(!whole.includes(TABLE_CUT));
});

test("Excel: a sheet full of '<c <c <c' takes time in proportion to its size (Prüfrunde 5)", async () => {
  const time = async (n: number) => {
    const file = xlsx(workbook({ A: "<c " + "<c ".repeat(n) }));
    const started = performance.now();
    await attachmentText("c.xlsx", file, 1000);
    return performance.now() - started;
  };
  await time(1000);
  const big = await time(2_000_000); // 6 MB: quadratic would be hours
  assert.ok(big < 3000, "took " + big);
});

test("Excel: an attribute that looks like an address changes nothing (Prüfrunde 5)", async () => {
  const file = xlsx(workbook({ A: `<row r="1"><c zz="r='XFD1048576'" r="A1"><v>1</v></c><c zz='r="A2"' r="B1"><v>2</v></c></row>` }));
  const book = readWorkbook(await officeFiles(file));
  assert.deepEqual(book.sheets[0].rows, [{ row: 1, cells: [{ col: 1, text: "1" }, { col: 2, text: "2" }] }]);
});

test("Office: a member called __proto__ is an ordinary file name (Prüfrunde 5)", async () => {
  const files = workbook({ A: '<row r="1"><c r="A1"><v>1</v></c></row>' });
  // fflate's zipSync would treat that key specially too: pack it under a name of the same length, then rename.
  const zip = new Uint8Array(zipSync({ ...files, "__proto_X": new Uint8Array(6000) }));
  const file = new Uint8Array(zip);
  const from = bytes("__proto_X");
  for (let i = 0; i + from.length <= file.length; i++) {
    if (from.every((b, j) => file[i + j] === b)) file[i + 8] = "_".charCodeAt(0);
  }
  const unpacked = await officeFiles(file);
  assert.equal(unpacked.get("__proto__")?.length, 6000);
  assert.equal(unpacked.size, Object.keys(files).length + 1);
  assert.equal(await attachmentText("a.xlsx", file, 1000), "Tabellenblatt A:\n1");
  await assert.rejects(officeBytes(file), /nicht lesen/); // never handed to the Word reader
  await assert.rejects(attachmentText("a.docx", file, 1000), /nicht lesen/);
});

test("Excel: many sheets with many cells stop at the cell limit (Prüfrunde 5)", async () => {
  const row = (r: number) => `<row r="${r}">${Array.from({ length: 100 }, (_, c) => `<c><v>${c}</v></c>`).join("")}</row>`;
  const sheet = Array.from({ length: 1000 }, (_, r) => row(r + 1)).join(""); // 100,000 cells
  const names = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`B${i}`, sheet]));
  const book = readWorkbook(await officeFiles(xlsx(workbook(names))));
  assert.ok(book.cut);
  assert.equal(book.sheets.reduce((n, s) => n + s.rows.reduce((m, r) => m + r.cells.length, 0), 0), MAX_CELLS);
});

test("Excel: a sheet behind an unusual file name is read like any other", async () => {
  const files = workbook({ A: "" });
  files["xl/_rels/workbook.xml.rels"] = bytes(`<Relationships><Relationship Id="rId1" Type="${REL}/worksheet" Target="/xl/blatt.xml.rels"/></Relationships>`);
  files["xl/blatt.xml.rels"] = bytes('<worksheet><sheetData><row r="3"><c r="B3" t="inlineStr"><is><t>da</t></is></c></row></sheetData></worksheet>');
  assert.equal(await attachmentText("a.xlsx", xlsx(files), 1000), "Tabellenblatt A:\n\tda");
});

test("Excel: no workbook inside is a clear error", async () => {
  await assert.rejects(attachmentText("a.xlsx", xlsx({ "a.xml": bytes("<x/>") }), 1000), /Tabelle lässt sich nicht lesen/);
});

test("XML reader: '>' in values, comments, CDATA, entities, broken end", () => {
  const tokens = [...scanXml(`<?xml version="1.0"?><!-- a > b --><a x="1>2" y='&lt;&#65;&#x42;'>t&amp;<![CDATA[<raw>]]></a><b/><c x="`)];
  assert.deepEqual(tokens, [
    { kind: "open", name: "a", attrs: new Map([["x", "1>2"], ["y", "<AB"]]), selfClosing: false },
    { kind: "text", text: "t&" },
    { kind: "text", text: "<raw>" },
    { kind: "close", name: "a" },
    { kind: "open", name: "b", attrs: new Map(), selfClosing: true },
  ]);
});

test("Word/Markdown preview tree: only plain tags, no links or scripts, cut when very long", () => {
  const tree = safeTree('<p onclick="x">Hallo <a href="https://x">Link</a><script>bad()</script></p><td colspan="2" style="x">z</td><img src="data:image/png;base64,AAAA">');
  assert.deepEqual(tree, { nodes: [{ tag: "p", children: ["Hallo ", "Link"] }, "z"], cut: false });
  const word = safeTree('<img src="data:image/png;base64,AAAA" alt="Logo"><img src="https://x/y.png">', true);
  assert.deepEqual(word.nodes, [{ img: "data:image/png;base64,AAAA", alt: "Logo" }]);
  assert.ok(safeTree("<p>x</p>".repeat(30_000)).cut);
});
