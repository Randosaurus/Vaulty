// Builds one PDF from all pages of a letter (photos and/or PDFs), so "Herunterladen" always gives a single file.
// The PDF library (@cantoo/pdf-lib, maintained fork of pdf-lib) runs in a worker with a time limit
// (pdf-export-worker.ts, Prüfrunde 3, B1): a broken PDF from a mail can no longer freeze the tab.

export interface ExportPart {
  kind: "pdf" | "png" | "jpg";
  bytes: Uint8Array<ArrayBuffer>;
  /** Pages of a PDF the owner hid (0-based): left out of the file. */
  skip?: number[];
}

/** Putting the file together takes longer than this: it is stopped. */
const EXPORT_TIME_LIMIT = 60_000;

async function toJpeg(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
  const bmp = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  canvas.getContext("2d")!.drawImage(bmp, 0, 0);
  bmp.close();
  const out = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Bild konnte nicht umgewandelt werden"))), "image/jpeg", 0.9)
  );
  return new Uint8Array(await out.arrayBuffer());
}

/**
 * `failed` counts the parts that could not be read and are missing from the file (a broken PDF from a mail,
 * a damaged picture); when not one part can be read, there is no file but an error.
 */
export async function buildPdf(urls: string[], names: string[], title: string, skips: number[][] = []): Promise<{ blob: Blob; failed: number }> {
  const parts: ExportPart[] = [];
  let failed = 0;
  for (let i = 0; i < urls.length; i++) {
    const res = await fetch(urls[i]);
    if (!res.ok) throw new Error(`Seite ${i + 1} konnte nicht geladen werden`);
    const blob = await res.blob();
    const name = names[i].toLowerCase();
    if (name.endsWith(".pdf")) parts.push({ kind: "pdf", bytes: new Uint8Array(await blob.arrayBuffer()), skip: skips[i] ?? [] });
    else if (name.endsWith(".png")) parts.push({ kind: "png", bytes: new Uint8Array(await blob.arrayBuffer()) });
    else if (name.endsWith(".jpg") || name.endsWith(".jpeg")) parts.push({ kind: "jpg", bytes: new Uint8Array(await blob.arrayBuffer()) });
    else {
      // webp etc. (own photos, quick)
      try { parts.push({ kind: "jpg", bytes: await toJpeg(blob) }); }
      catch { failed++; }
    }
  }

  const worker = new Worker(new URL("./pdf-export-worker.ts", import.meta.url), { type: "module" });
  try {
    const { bytes, failed: unreadable } = await new Promise<{ bytes: Uint8Array<ArrayBuffer>; failed: number }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Das PDF ließ sich nicht in angemessener Zeit zusammenstellen.")), EXPORT_TIME_LIMIT);
      worker.onmessage = (event: MessageEvent<{ bytes?: Uint8Array<ArrayBuffer>; failed?: number; error?: boolean }>) => {
        clearTimeout(timer);
        if (event.data.bytes) resolve({ bytes: event.data.bytes, failed: event.data.failed ?? 0 });
        else reject(new Error("Keine Seite dieses Briefs ließ sich lesen."));
      };
      worker.onerror = () => { clearTimeout(timer); reject(new Error("Das PDF ließ sich nicht zusammenstellen.")); };
      worker.postMessage({ parts, title }, parts.map((p) => p.bytes.buffer));
    });
    return { blob: new Blob([bytes], { type: "application/pdf" }), failed: failed + unreadable };
  } finally {
    worker.terminate();
  }
}
