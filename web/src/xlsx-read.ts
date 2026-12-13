// Reads the cells of an Excel file (xlsx) ourselves, for the preview and for the AI (Prüfrunde 5).
// The former Excel library filled every gap between the cells it found, so a small file could ask for
// billions of empty fields; a size check in front of it was bypassed three times (Prüfrunde 3, 4 and 5).
// Here only the cells that really stand in the file are collected, at most MAX_CELLS in all, and every
// XML file is read in one forward pass (xml-scan.ts). Nothing is filled in, so there is nothing to check first.
// Pure module (no DOM): also runs in Node for tests and in the office worker.

import { localName, scanXml } from "./xml-scan.ts";

export interface SheetCell { col: number; text: string }
export interface SheetRow { row: number; cells: SheetCell[] }
export interface Sheet { name: string; rows: SheetRow[] }
export interface Workbook { sheets: Sheet[]; cut: boolean }

/** Cells collected from the whole file at most; the rest is left out ("cut"). */
export const MAX_CELLS = 300_000;
const MAX_SHEETS = 100;
const MAX_ROW = 1_048_576;
const MAX_COL = 16_384;

const odd = () => new Error("Die Tabelle lässt sich nicht lesen.");

function dirOf(path: string): string {
  const at = path.lastIndexOf("/");
  return at < 0 ? "" : path.slice(0, at + 1);
}

/** A link target relative to the file that names it ("worksheets/sheet1.xml", "../x.xml", "/xl/x.xml"). */
export function resolvePath(from: string, target: string): string {
  const parts = (target.startsWith("/") ? target.slice(1) : dirOf(from) + target).split("/");
  const out: string[] = [];
  for (const part of parts) {
    if (part === "..") out.pop();
    else if (part !== "." && part !== "") out.push(part);
  }
  return out.join("/");
}

const text = (files: Map<string, Uint8Array>, path: string) => {
  const data = files.get(path);
  return data ? new TextDecoder().decode(data) : undefined;
};

/** Id → { type, path } of the links of one file (its "_rels/<name>.rels"). */
function links(files: Map<string, Uint8Array>, path: string): Map<string, { type: string; path: string }> {
  const out = new Map<string, { type: string; path: string }>();
  const xml = text(files, `${dirOf(path)}_rels/${path.slice(dirOf(path).length)}.rels`);
  if (xml === undefined) return out;
  for (const t of scanXml(xml)) {
    if (t.kind !== "open" || localName(t.name) !== "Relationship") continue;
    const id = t.attrs.get("Id");
    const target = t.attrs.get("Target");
    if (!id || !target || t.attrs.get("TargetMode") === "External") continue;
    out.set(id, { type: t.attrs.get("Type") ?? "", path: resolvePath(path, target) });
  }
  return out;
}

const byType = (all: Map<string, { type: string; path: string }>, type: string) =>
  [...all.values()].find((l) => l.type.endsWith("/" + type))?.path;

/** Texts of <t> inside one item, without the phonetic guides (<rPh>) Excel adds to Japanese text. */
function sharedStrings(xml: string | undefined): string[] {
  const out: string[] = [];
  if (xml === undefined) return out;
  let item: string[] | null = null;
  let inT = false;
  let inPhonetic = 0;
  for (const t of scanXml(xml)) {
    if (t.kind === "open") {
      const name = localName(t.name);
      if (name === "si" && !t.selfClosing) item = [];
      else if (name === "si") out.push("");
      else if (name === "rPh" && !t.selfClosing) inPhonetic++;
      else if (name === "t" && !t.selfClosing) inT = true;
    } else if (t.kind === "close") {
      const name = localName(t.name);
      if (name === "si" && item) { out.push(item.join("")); item = null; }
      else if (name === "rPh" && inPhonetic) inPhonetic--;
      else if (name === "t") inT = false;
    } else if (item && inT && !inPhonetic) item.push(t.text);
  }
  return out;
}

/** Built-in number formats that show a date (14–17, 22, 27–36, 50–58). */
const DATE_FORMATS = new Set([14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

/** For every cell style (its index): does it show the number as a date? */
function dateStyles(xml: string | undefined): boolean[] {
  const out: boolean[] = [];
  if (xml === undefined) return out;
  const custom = new Map<number, boolean>();
  let inCellXfs = false;
  for (const t of scanXml(xml)) {
    if (t.kind === "open") {
      const name = localName(t.name);
      if (name === "numFmt") {
        // Quoted text, escaped characters and [colours/conditions] are no date parts.
        const code = (t.attrs.get("formatCode") ?? "").slice(0, 200).replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "");
        custom.set(Number(t.attrs.get("numFmtId")), /[dy]/i.test(code));
      } else if (name === "cellXfs" && !t.selfClosing) inCellXfs = true;
      else if (name === "xf" && inCellXfs) {
        const id = Number(t.attrs.get("numFmtId") ?? 0);
        out.push(custom.get(id) ?? DATE_FORMATS.has(id));
      }
    } else if (t.kind === "close" && localName(t.name) === "cellXfs") inCellXfs = false;
  }
  return out;
}

/** A date number as Excel counts it (days since 1900, or since 1904) in German writing, e.g. 5.3.2026. */
export function excelDate(serial: number, from1904 = false): string {
  const ms = Math.round((serial + (from1904 ? 1462 : 0) - 25569) * 86_400_000);
  const d = new Date(ms);
  if (isNaN(d.getTime())) return String(serial);
  return `${d.getUTCDate()}.${d.getUTCMonth() + 1}.${d.getUTCFullYear()}`;
}

/** "BC12" → [55, 12]; anything else → null. */
function cellRef(ref: string | undefined): [number, number] | null {
  const m = ref && /^([A-Za-z]{1,3})([1-9][0-9]{0,6})$/.exec(ref);
  if (!m) return null;
  const col = [...m[1].toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
  return [col, Number(m[2])];
}

interface SheetContext { strings: string[]; dates: boolean[]; from1904: boolean; budget: { left: number } }

/** The cells of one worksheet in order of rows and columns. */
function readSheet(xml: string, ctx: SheetContext): { rows: SheetRow[]; cut: boolean } {
  const rows = new Map<number, SheetCell[]>();
  let row = 0;
  let col = 0;
  let cell: { col: number; row: number; type: string; style: number; value: string[]; inline: string[] } | null = null;
  let inV = false;
  let inInline = false;
  let inT = false;
  let inPhonetic = 0;
  let cut = false;
  for (const t of scanXml(xml)) {
    if (t.kind === "open") {
      const name = localName(t.name);
      if (name === "row") {
        const r = Number(t.attrs.get("r"));
        row = Number.isInteger(r) && r >= 1 && r <= MAX_ROW ? r : row + 1;
        col = 0;
      } else if (name === "c") {
        const ref = cellRef(t.attrs.get("r"));
        // A cell without (readable) address follows the one before it, as Excel does.
        const [c, r] = ref ?? [col + 1, row || 1];
        col = c;
        cell = { col: c, row: r, type: t.attrs.get("t") ?? "n", style: Number(t.attrs.get("s") ?? 0), value: [], inline: [] };
        if (t.selfClosing) cell = null; // no value
      } else if (cell && name === "v" && !t.selfClosing) inV = true;
      else if (cell && name === "is" && !t.selfClosing) inInline = true;
      else if (inInline && name === "rPh" && !t.selfClosing) inPhonetic++;
      else if (inInline && name === "t" && !t.selfClosing) inT = true;
    } else if (t.kind === "close") {
      const name = localName(t.name);
      if (name === "v") inV = false;
      else if (name === "t") inT = false;
      else if (name === "rPh" && inPhonetic) inPhonetic--;
      else if (name === "is") inInline = false;
      else if (name === "c" && cell) {
        const value = cellValue(cell, ctx);
        if (value !== "" && cell.row <= MAX_ROW && cell.col <= MAX_COL) {
          if (ctx.budget.left <= 0) { cut = true; break; }
          ctx.budget.left--;
          let list = rows.get(cell.row);
          if (!list) rows.set(cell.row, (list = []));
          list.push({ col: cell.col, text: value });
        }
        cell = null;
      }
    } else if (cell && inV) cell.value.push(t.text);
    else if (cell && inInline && inT && !inPhonetic) cell.inline.push(t.text);
  }
  const sorted = [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([r, cells]) => ({ row: r, cells: cells.sort((a, b) => a.col - b.col) }));
  return { rows: sorted, cut };
}

function cellValue(cell: { type: string; style: number; value: string[]; inline: string[] }, ctx: SheetContext): string {
  const v = cell.value.join("").trim();
  switch (cell.type) {
    case "s": return ctx.strings[Number(v)] ?? "";
    case "inlineStr": return cell.inline.join("");
    case "b": return v === "1" ? "WAHR" : v === "0" ? "FALSCH" : v;
    case "e": case "str": case "d": return v;
    default: {
      const n = Number(v);
      return v && Number.isFinite(n) && ctx.dates[cell.style] ? excelDate(n, ctx.from1904) : v;
    }
  }
}

/** All worksheets of an unpacked xlsx (file name → bytes). Throws if it is no Excel workbook. */
export function readWorkbook(files: Map<string, Uint8Array>): Workbook {
  const book = links(files, "");
  const bookPath = byType(book, "officeDocument") ?? "xl/workbook.xml";
  const bookXml = text(files, bookPath);
  if (bookXml === undefined) throw odd();
  const parts = links(files, bookPath);
  const ctx: SheetContext = {
    strings: sharedStrings(text(files, byType(parts, "sharedStrings") ?? "")),
    dates: dateStyles(text(files, byType(parts, "styles") ?? "")),
    from1904: false,
    budget: { left: MAX_CELLS },
  };
  const listed: { name: string; path: string }[] = [];
  for (const t of scanXml(bookXml)) {
    if (t.kind !== "open") continue;
    const name = localName(t.name);
    if (name === "workbookPr") ctx.from1904 = /^(1|true)$/.test(t.attrs.get("date1904") ?? "");
    if (name !== "sheet") continue;
    const id = [...t.attrs.entries()].find(([key]) => localName(key) === "id" && key.includes(":"))?.[1];
    const link = id ? parts.get(id) : undefined;
    if (link?.type.endsWith("/worksheet")) listed.push({ name: t.attrs.get("name") || `Blatt ${listed.length + 1}`, path: link.path });
  }
  const sheets: Sheet[] = [];
  let cut = listed.length > MAX_SHEETS;
  for (const { name, path } of listed.slice(0, MAX_SHEETS)) {
    const xml = text(files, path);
    if (xml === undefined) continue;
    const sheet = readSheet(xml, ctx);
    sheets.push({ name, rows: sheet.rows });
    if (sheet.cut) { cut = true; break; }
  }
  return { sheets, cut };
}

/** How many empty columns in a row still get one tab each; a wider gap names the cell's column instead. */
export const MAX_TAB_GAP = 30;

/** The column's name as Excel shows it: 1 → A, 27 → AA. */
export function columnName(col: number): string {
  let name = "";
  for (let n = col; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/**
 * A sheet as text for the AI: one line per row, cells separated by tabs at their column, so a value stands under
 * its heading. After a gap of more than MAX_TAB_GAP empty columns the cell names its column ("AZ: 7") instead of
 * that many tabs; before, gaps were cut to 5 tabs and values slid under the wrong heading (Prüfrunde 6).
 */
export function sheetText(sheet: Sheet, max: number): string {
  const lines: string[] = [];
  let length = 0;
  for (const { cells } of sheet.rows) {
    let line = "";
    let at = 1;
    for (const { col, text } of cells) {
      line += col - at > MAX_TAB_GAP ? `${line ? "\t" : ""}${columnName(col)}: ${text}` : "\t".repeat(col - at) + text;
      at = col;
    }
    lines.push(line.trimEnd());
    length += line.length + 1;
    if (length > max) break;
  }
  return lines.filter(Boolean).join("\n");
}

/** The top left corner of a sheet as a table (rows × columns), empty cells as "". */
export function sheetGrid(sheet: Sheet, maxRows: number, maxCols: number): { rows: string[][]; cut: boolean } {
  const lastRow = sheet.rows.at(-1)?.row ?? 0;
  let lastCol = 0;
  for (const r of sheet.rows) lastCol = Math.max(lastCol, r.cells.at(-1)?.col ?? 0);
  const height = Math.min(lastRow, maxRows);
  const width = Math.min(lastCol, maxCols);
  const grid = Array.from({ length: height }, () => Array<string>(width).fill(""));
  for (const { row, cells } of sheet.rows) {
    if (row > height) break;
    for (const { col, text } of cells) if (col <= width) grid[row - 1][col - 1] = text;
  }
  return { rows: grid, cut: lastRow > maxRows || lastCol > maxCols };
}
