// Reads Word, Excel and Markdown attachments in their own thread (office.ts): a file that keeps a reader busy
// too long is stopped from outside (worker.terminate) instead of freezing the page (Prüfrunde 5).
import { attachmentText, officeBytes, officeFiles } from "./attachment-text";
import { safeTree, type SafeNode } from "./safe-tree";
import { readWorkbook, sheetGrid } from "./xlsx-read";

export type OfficePreview =
  | { kind: "html"; nodes: SafeNode[]; cut: boolean }
  | { kind: "sheets"; sheets: { name: string; rows: string[][]; cut: boolean }[]; cut: boolean };

export type OfficeRequest =
  | { op: "text"; filename: string; bytes: Uint8Array<ArrayBuffer>; max: number }
  | { op: "preview"; filename: string; bytes: Uint8Array<ArrayBuffer> };

export type OfficeAnswer = { ok: true; text?: string; preview?: OfficePreview } | { ok: false; error: string };

/** Markdown is shown up to this many bytes. */
const MARKDOWN_PREVIEW = 256_000;

async function preview(filename: string, bytes: Uint8Array<ArrayBuffer>): Promise<OfficePreview> {
  const ext = filename.toLowerCase().split(".").at(-1);
  if (ext === "md") {
    const { decodeText } = await import("./attachment-text");
    const { marked } = await import("marked");
    const tree = safeTree(marked.parse(decodeText(bytes.subarray(0, MARKDOWN_PREVIEW)), { async: false }));
    return { kind: "html", nodes: tree.nodes, cut: tree.cut || bytes.length > MARKDOWN_PREVIEW };
  }
  if (ext === "docx") {
    const { default: mammoth } = await import("mammoth");
    const html = await mammoth.convertToHtml({ arrayBuffer: await officeBytes(bytes) }, { externalFileAccess: false, includeEmbeddedStyleMap: false });
    return { kind: "html", ...safeTree(html.value, true) };
  }
  if (ext === "xlsx") {
    const book = readWorkbook(await officeFiles(bytes));
    return { kind: "sheets", sheets: book.sheets.map((sheet) => ({ name: sheet.name, ...sheetGrid(sheet, 200, 40) })), cut: book.cut };
  }
  throw new Error("Für diese Datei gibt es keine Vorschau.");
}

self.onmessage = async (event: MessageEvent<OfficeRequest>) => {
  const request = event.data;
  let answer: OfficeAnswer;
  try {
    answer = request.op === "text"
      ? { ok: true, text: await attachmentText(request.filename, request.bytes, request.max) }
      : { ok: true, preview: await preview(request.filename, request.bytes) };
  } catch (err) {
    answer = { ok: false, error: err instanceof Error && err.message ? err.message : "Die Datei lässt sich nicht lesen." };
  }
  self.postMessage(answer);
};
