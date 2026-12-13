// Browser side of the document scan: reads a photo, hands it to the scan thread (scan-worker.ts) and
// turns the result into the JPEG that is stored. The photo itself is never stored, only the scan.
import type { PageGuess, Quad } from "./scan-pure";
import type { ScanAnswer, ScanRequest } from "./scan-worker";

const MAX_PHOTO_EDGE = 4096; // larger photos are scaled down first (memory on phones)
const PAGE_LONG_EDGE = 2923; // A4 at 250 dpi (decided 10.12.2026: 300 dpi made the files too large)
const PREVIEW_EDGE = 1600; // the copy of the photo that is shown while the corners are set
// A page should take about this much room. Browsers differ a lot in how large they store a picture at
// the same quality (Safari on the iPhone: more than twice the size of Chrome), so the quality is not
// fixed: it is lowered step by step until the page fits.
const TARGET_BYTES = 350 * 1024; // for a full A4 page; smaller pages get less in proportion
const A4_PIXELS = 2067 * 2923;
const QUALITY_STEPS = [0.82, 0.7, 0.6, 0.5, 0.4];
const QUALITY_FLOOR_PRINT = 0.55; // a page left as photographed (flyer, photo) shows blocks below this

export type WhitenMode = "auto" | "on" | "off";

export interface ScanResult {
  file: File;
  /** Whether the paper was made white (in "auto" mode Vaulty decides). */
  whitened: boolean;
}

export interface ScanSession {
  /** Smaller copy of the photo, for the corner screen. */
  preview: HTMLCanvasElement;
  photoW: number;
  photoH: number;
  /** The sheet Vaulty found (corners in photo pixels). */
  guess: PageGuess;
  render(quad: Quad, whiten: WhitenMode, trim: boolean): Promise<ScanResult>;
  /** Frees the photo and stops the scan thread. */
  close(): void;
}

function canvasOf(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Bild konnte nicht verarbeitet werden.");
  return { canvas, ctx };
}

export async function openScan(file: File): Promise<ScanSession> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error("Dieses Bildformat kann der Browser nicht lesen. Bitte als JPG, PNG oder PDF.");
  }
  let pixels: ImageData;
  let preview: HTMLCanvasElement;
  try {
    const scale = Math.min(1, MAX_PHOTO_EDGE / Math.max(bitmap.width, bitmap.height));
    const full = canvasOf(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
    full.ctx.fillStyle = "#fff";
    full.ctx.fillRect(0, 0, full.canvas.width, full.canvas.height);
    full.ctx.drawImage(bitmap, 0, 0, full.canvas.width, full.canvas.height);
    pixels = full.ctx.getImageData(0, 0, full.canvas.width, full.canvas.height);
    const small = Math.min(1, PREVIEW_EDGE / Math.max(full.canvas.width, full.canvas.height));
    const shown = canvasOf(Math.round(full.canvas.width * small), Math.round(full.canvas.height * small));
    shown.ctx.drawImage(full.canvas, 0, 0, shown.canvas.width, shown.canvas.height);
    preview = shown.canvas;
    full.canvas.width = 0; // give the memory back right away
    full.canvas.height = 0;
  } finally {
    bitmap.close();
  }

  const worker = new Worker(new URL("./scan-worker.ts", import.meta.url), { type: "module" });
  let nextId = 1;
  let closed = false;
  const waiting = new Map<number, { resolve: (a: ScanAnswer) => void; reject: (e: Error) => void }>();
  const failAll = () => {
    for (const w of waiting.values()) w.reject(new Error("Das Bild ließ sich nicht verarbeiten."));
    waiting.clear();
  };
  worker.onmessage = (event: MessageEvent<ScanAnswer>) => {
    const w = waiting.get(event.data.id);
    if (!w) return;
    waiting.delete(event.data.id);
    if ("error" in event.data) w.reject(new Error("Das Bild ließ sich nicht verarbeiten."));
    else w.resolve(event.data);
  };
  worker.onerror = failAll;
  const ask = (request: ScanRequest, transfer: Transferable[] = []): Promise<ScanAnswer> =>
    new Promise((resolve, reject) => {
      if (closed) return reject(new Error("Abgebrochen."));
      waiting.set(request.id, { resolve, reject });
      worker.postMessage(request, transfer);
    });
  const close = () => {
    if (closed) return;
    closed = true;
    worker.terminate();
    failAll();
    preview.width = 0;
    preview.height = 0;
  };

  const photoW = pixels.width;
  const photoH = pixels.height;
  let guess: PageGuess;
  try {
    const buffer = pixels.data.buffer as ArrayBuffer;
    const answer = await ask({ id: nextId++, type: "load", w: photoW, h: photoH, buffer }, [buffer]);
    if (!("guess" in answer)) throw new Error("Das Bild ließ sich nicht verarbeiten.");
    guess = answer.guess;
  } catch (err) {
    close();
    throw err;
  }

  const render = async (quad: Quad, whiten: WhitenMode, trim: boolean): Promise<ScanResult> => {
    // `trim` shaves a hair off every side, so no strip of table remains at a paper edge that is not
    // perfectly straight. Not for a picture that is taken as a whole.
    const answer = await ask({ id: nextId++, type: "render", quad, maxLong: PAGE_LONG_EDGE, inset: trim ? 0.004 : 0, whiten });
    if (!("buffer" in answer)) throw new Error("Das Bild ließ sich nicht verarbeiten.");
    const page = canvasOf(answer.w, answer.h);
    page.ctx.putImageData(new ImageData(new Uint8ClampedArray(answer.buffer), answer.w, answer.h), 0, 0);
    const budget = Math.max(60 * 1024, (TARGET_BYTES * answer.w * answer.h) / A4_PIXELS);
    let blob: Blob | null = null;
    for (const quality of QUALITY_STEPS) {
      if (!answer.whitened && quality < QUALITY_FLOOR_PRINT) break;
      blob = await new Promise<Blob | null>((resolve) => page.canvas.toBlob(resolve, "image/jpeg", quality));
      if (!blob || blob.size <= budget) break;
    }
    page.canvas.width = 0;
    page.canvas.height = 0;
    if (!blob) throw new Error("Bild konnte nicht verarbeitet werden.");
    return { file: new File([blob], "seite.jpg", { type: "image/jpeg" }), whitened: answer.whitened };
  };

  return { preview, photoW, photoH, guess, render, close };
}
