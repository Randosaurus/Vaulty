// Reading text attachments (TXT, MD, CSV, Word, Excel) without any DOM: for the preview and for the AI.
// Word and Excel are only ever read in the office worker (office.ts), which is stopped after a time limit.

/** Attachments with a preview and with text the AI reads (besides PDF and images). */
export const TEXT_ATTACHMENT = /\.(txt|md|csv|docx|xlsx)$/i;

export type Rows = unknown[][];

export function decodeText(data: Uint8Array): string {
  if (data[0] === 255 && data[1] === 254) return new TextDecoder("utf-16le").decode(data);
  if (data[0] === 254 && data[1] === 255) return new TextDecoder("utf-16be").decode(data);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(data); }
  catch { return new TextDecoder("windows-1252").decode(data); }
}

const OFFICE_LIMIT = 24 * 1024 * 1024;
const OFFICE_FILES = 1500;
const tooBig = () => new Error("Die Datei ist zu groß für die Vorschau.");
const unreadable = () => new Error("Die Datei lässt sich nicht lesen.");

/**
 * Unpacks an Office file (a ZIP) with checked sizes. Sizes come from the ZIP's own table of contents, and
 * unpacking stops the moment more comes out than a member claims: a ZIP that lies about its sizes costs no
 * time (Prüfrunde 2, A14). The members go into a Map, where no file name has a special meaning: a member
 * called "__proto__" in a plain object turned every byte into a file of its own (Prüfrunde 5).
 */
export async function officeFiles(bytes: Uint8Array<ArrayBuffer>): Promise<Map<string, Uint8Array>> {
  const { Inflate } = await import("fflate");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (at: number) => (at + 4 <= bytes.length ? view.getUint32(at, true) : -1);
  const u16 = (at: number) => (at + 2 <= bytes.length ? view.getUint16(at, true) : -1);

  let end = -1; // end of the table of contents: within the last 64 KB
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (u32(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw unreadable();
  const count = u16(end + 10);
  if (count > OFFICE_FILES) throw tooBig();

  const inflate = (data: Uint8Array, size: number): Uint8Array => {
    const out = new Uint8Array(size);
    let got = 0;
    const stream = new Inflate((chunk) => {
      if (got + chunk.length > size) throw tooBig();
      out.set(chunk, got);
      got += chunk.length;
    });
    const step = 16 * 1024;
    if (!data.length) stream.push(data, true);
    for (let i = 0; i < data.length; i += step) stream.push(data.subarray(i, i + step), i + step >= data.length);
    if (got !== size) throw unreadable();
    return out;
  };

  const files = new Map<string, Uint8Array>();
  let total = 0;
  let at = u32(end + 16);
  for (let n = 0; n < count; n++) {
    if (u32(at) !== 0x02014b50) throw unreadable();
    const method = u16(at + 10);
    const packed = u32(at + 20);
    const size = u32(at + 24);
    const nameLength = u16(at + 28);
    const local = u32(at + 42);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + u16(at + 30) + u16(at + 32);
    if (name.endsWith("/")) continue;
    total += size;
    if (total > OFFICE_LIMIT || size === 0xffffffff) throw tooBig();
    if (u32(local) !== 0x04034b50) throw unreadable();
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    const data = bytes.subarray(start, start + packed);
    if (data.length !== packed) throw unreadable();
    if (method === 0 && packed === size) files.set(name, data);
    else if (method === 8) {
      try { files.set(name, inflate(data, size)); }
      catch (err) { throw err instanceof Error && err.message === tooBig().message ? err : unreadable(); }
    }
    else throw unreadable();
  }
  return files;
}

/** The checked members packed again for the Word reader, so it only ever sees what officeFiles let through. */
export async function officeBytes(bytes: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> {
  const { zipSync } = await import("fflate");
  const files = await officeFiles(bytes);
  // The packer's own lists are plain objects: a member with this name would change their kind, not their content.
  if (files.has("__proto__")) throw unreadable();
  return new Uint8Array(zipSync(Object.fromEntries(files), { level: 0 })).buffer;
}

/** CSV as exported by banks and spreadsheets: separator ; , or tab, quoted fields with "". */
export function parseCsv(text: string, maxRows = Infinity): Rows {
  const firstLine = text.slice(0, text.search(/\r?\n|$/));
  const count = (c: string) => firstLine.split(c).length;
  const sep = [";", "\t", ","].reduce((best, c) => (count(c) > count(best) ? c : best), ";");
  const rows: Rows = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length && rows.length < maxRows; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === sep) { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  if ((field !== "" || row.length) && rows.length < maxRows) { row.push(field); rows.push(row); }
  return rows;
}

export const cellText = (cell: unknown) => (cell instanceof Date ? cell.toLocaleDateString("de-DE") : String(cell ?? ""));

/**
 * Ends the text of an Excel file that was read only in part (more than 100 sheets, or too many cells): the AI sees
 * it, and the letter says "Nicht alles gelesen" (ai.ts, Prüfrunde 6).
 */
export const TABLE_CUT = "[… Rest der Tabelle fehlt, die Datei ist zu groß]";

/** Plain text of a text attachment for the AI (at most `max` characters). Throws if the file cannot be read. */
export async function attachmentText(filename: string, bytes: Uint8Array<ArrayBuffer>, max: number): Promise<string> {
  const ext = filename.toLowerCase().split(".").at(-1);
  const rowsText = (rows: Rows) => rows.map((row) => row.map(cellText).join("\t").trimEnd()).filter(Boolean).join("\n");
  let text: string;
  let cut = false;
  if (ext === "txt" || ext === "md") text = decodeText(bytes.subarray(0, max * 4));
  else if (ext === "csv") text = rowsText(parseCsv(decodeText(bytes.subarray(0, max * 4))));
  else if (ext === "docx") {
    const { default: mammoth } = await import("mammoth");
    text = (await mammoth.extractRawText({ arrayBuffer: await officeBytes(bytes) })).value;
  } else if (ext === "xlsx") {
    const { readWorkbook, sheetText } = await import("./xlsx-read.ts");
    const book = readWorkbook(await officeFiles(bytes));
    const parts: string[] = [];
    let left = max;
    for (const sheet of book.sheets) {
      if (left <= 0) break;
      const part = `Tabellenblatt ${sheet.name}:\n${sheetText(sheet, left)}`;
      parts.push(part);
      left -= part.length + 2;
    }
    text = parts.join("\n\n");
    cut = book.cut;
  } else return "";
  text = text.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (text.length > max) return text.slice(0, max) + "\n[… gekürzt]";
  return cut ? text + "\n" + TABLE_CUT : text;
}
