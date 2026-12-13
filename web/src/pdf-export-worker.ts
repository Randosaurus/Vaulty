// Puts "Herunterladen" together in its own thread (pdfexport.ts): a PDF from a mail that keeps the PDF library
// busy for too long is stopped from outside (worker.terminate) instead of freezing the tab (Prüfrunde 3, B1).
import type { ExportPart } from "./pdfexport";

const A4_WIDTH = 595.28; // points

// A part that cannot be read (a broken PDF from a mail, a damaged picture) is left out and counted, the rest
// still makes the file (12.12.2026, like "Drucken"); only when nothing at all can be read is there no file.
self.onmessage = async (event: MessageEvent<{ parts: ExportPart[]; title: string }>) => {
  try {
    const { PDFDocument } = await import("@cantoo/pdf-lib");
    const out = await PDFDocument.create();
    out.setTitle(event.data.title);
    let failed = 0;
    for (const part of event.data.parts) {
      try {
        if (part.kind === "pdf") {
          const src = await PDFDocument.load(part.bytes, { ignoreEncryption: true });
          const skip = part.skip ?? [];
          const copied = await out.copyPages(src, src.getPageIndices().filter((i) => !skip.includes(i)));
          copied.forEach((p) => out.addPage(p));
          continue;
        }
        const img = part.kind === "png" ? await out.embedPng(part.bytes) : await out.embedJpg(part.bytes);
        // Page as wide as A4, height follows the photo, so nothing is cut off or squeezed.
        const height = (A4_WIDTH * img.height) / img.width;
        const page = out.addPage([A4_WIDTH, height]);
        page.drawImage(img, { x: 0, y: 0, width: A4_WIDTH, height });
      } catch {
        failed++;
      }
    }
    if (!out.getPageCount()) throw new Error("nothing readable");
    const bytes = await out.save();
    self.postMessage({ bytes, failed }, { transfer: [bytes.buffer] });
  } catch {
    self.postMessage({ error: true });
  }
};
