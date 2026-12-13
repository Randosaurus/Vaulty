// Limits for what the AI gets to read (the stored original always stays complete).
import { shownIndices } from "./hidden-pages.ts";

/** The AI sees at most this much of a long letter: the contract is in front, the small print at the end. */
export const AI_MAX_PDF_PAGES = 20;
export const AI_MAX_ATTACHMENT_TEXT = 40_000;

/**
 * The first AI_MAX_PDF_PAGES pages of a PDF (the stored original stays complete). null when the PDF cannot be
 * loaded or shortened: then it does not go to the AI at all, never whole (Prüfrunde 3, A7).
 */
export async function firstPdfPages(
  bytes: Uint8Array<ArrayBuffer>,
  skip: readonly number[] = []
): Promise<{ bytes: Uint8Array<ArrayBuffer>; total: number } | null> {
  const { PDFDocument } = await import("@cantoo/pdf-lib");
  try {
    const source = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const all = source.getPageCount();
    if (all < 1) return null;
    // Pages the owner hid (0-based in `skip`) are cut out first; `total` counts the pages left.
    const shown = shownIndices(all, skip);
    const total = shown.length;
    if (!total) return { bytes: new Uint8Array(0), total: 0 };
    if (total === all && total <= AI_MAX_PDF_PAGES) return { bytes, total };
    const short = await PDFDocument.create();
    const copied = await short.copyPages(source, shown.slice(0, AI_MAX_PDF_PAGES));
    copied.forEach((page) => short.addPage(page));
    return { bytes: new Uint8Array(await short.save()), total };
  } catch {
    return null;
  }
}
