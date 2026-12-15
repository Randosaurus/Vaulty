// Schwärzen (NEXTSTEPS 1, 14.12.2026): the pictures the AI gets of a letter marked "streng vertraulich". Every page
// is drawn anew on this device and the owner's black boxes are burned into it; what goes out is only this picture
// (JPEG), never the photo or PDF file itself. A PDF can hold more than its pages show (a text layer, embedded files
// like the data of an e-invoice, form fields), a photo its own details (EXIF): a newly drawn picture holds only what
// is to be seen. When a page cannot be drawn in time, this throws: nothing of the letter is sent then. Only a PDF
// that needs a password or is no PDF at all is left out on its own (Prüfrunde 8).
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { boxPixels, isUnopenablePdf, type Redaction } from "./redact-pure";

/** Long side of a photo sent (OpenAI scales pictures down further anyway). */
const PHOTO_MAX_SIDE = 2400;
/** Width of a PDF page drawn for the AI: about 200 dpi on A4, as for printing (pdfview.ts). */
const PDF_WIDTH = 1654;
/** A page shaped like a long strip would need a huge picture (same limit as pdfview.ts). */
const MAX_HEIGHT = 4000;
const QUALITY = 0.9;
/** A page that takes longer to draw stops the reading: a file that hangs never leaves anything half done. */
const PAGE_TIME_LIMIT = 20_000;

export class RedactError extends Error {
  constructor() {
    super("Eine Seite ließ sich nicht schwärzen, deshalb wurde nichts an die KI geschickt.");
  }
}

/** A PDF with a password, or no real PDF (isUnopenablePdf): left out, nothing of it goes to the AI. */
export class UnopenablePdfError extends Error {
  constructor() {
    super("PDF lässt sich nicht öffnen.");
  }
}

function inTime<T>(work: Promise<T>): Promise<T> {
  let timer = 0;
  const late = new Promise<never>((_, reject) => { timer = window.setTimeout(() => reject(new RedactError()), PAGE_TIME_LIMIT); });
  return Promise.race([work, late]).finally(() => window.clearTimeout(timer));
}

/** Fills the boxes black on a drawn page. */
function burn(canvas: HTMLCanvasElement, boxes: readonly Redaction[]): void {
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#000";
  for (const box of boxes) {
    const r = boxPixels(box, canvas.width, canvas.height);
    if (r.w > 0 && r.h > 0) ctx.fillRect(r.x, r.y, r.w, r.h);
  }
}

async function jpeg(canvas: HTMLCanvasElement): Promise<Uint8Array<ArrayBuffer>> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", QUALITY));
  if (!blob) throw new RedactError();
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * A photo (JPEG, PNG, WebP) with its boxes burned in. Drawn through an <img>, so it is turned exactly as Vaulty shows
 * it (the browser applies the EXIF orientation), and the boxes land where the owner drew them.
 */
export async function redactedPhoto(bytes: Uint8Array<ArrayBuffer>, mime: string, boxes: readonly Redaction[]): Promise<Uint8Array<ArrayBuffer>> {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const canvas = document.createElement("canvas");
  try {
    const img = new Image();
    img.src = url;
    await inTime(img.decode()).catch(() => { throw new RedactError(); });
    const { naturalWidth: w, naturalHeight: h } = img;
    if (!w || !h) throw new RedactError();
    const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(w, h));
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff"; // JPEG has no transparency: a see-through PNG would turn black
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    burn(canvas, boxes);
    return await jpeg(canvas);
  } finally {
    URL.revokeObjectURL(url);
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * The pages of a PDF that are not in `skip` (0-based), at most `limit` of them, each drawn with its boxes burned in
 * (`boxesOf(n)`, n counted from 1). `total` is the number of pages not skipped.
 */
export async function redactedPdf(
  bytes: Uint8Array<ArrayBuffer>, skip: readonly number[], limit: number, boxesOf: (n: number) => Redaction[],
): Promise<{ pictures: Uint8Array<ArrayBuffer>[]; total: number }> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  // A copy: PDF.js hands the bytes over to its worker, the letter's page stays as it is.
  const loading = pdfjs.getDocument({ data: bytes.slice(), standardFontDataUrl: "/pdfjs/standard_fonts/" });
  const canvas = document.createElement("canvas");
  try {
    const doc = await inTime(loading.promise).catch((err) => { throw isUnopenablePdf(err) ? new UnopenablePdfError() : new RedactError(); });
    const shown = [...Array(doc.numPages).keys()].filter((i) => !skip.includes(i));
    const pictures: Uint8Array<ArrayBuffer>[] = [];
    for (const i of shown.slice(0, limit)) {
      await inTime((async () => {
        const page = await doc.getPage(i + 1);
        const base = page.getViewport({ scale: 1 });
        // The same view as on screen (pdfview.ts), turned as the PDF says, so the boxes land where they were drawn.
        const viewport = page.getViewport({ scale: Math.min(PDF_WIDTH / base.width, MAX_HEIGHT / base.height) });
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, viewport }).promise;
        burn(canvas, boxesOf(i + 1));
        pictures.push(await jpeg(canvas));
      })()).catch((err) => { throw err instanceof RedactError ? err : new RedactError(); });
    }
    return { pictures, total: shown.length };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    void loading.destroy();
  }
}
