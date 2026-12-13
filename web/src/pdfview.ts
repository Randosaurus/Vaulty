// Draws the pages of a PDF onto canvases, so PDFs look exactly like photographed pages.
// PDF.js is loaded only when a PDF is actually shown (keeps the app start fast).
// Memory (Prüfrunde 3, B1): nothing is loaded before the PDF comes near the screen (a collapsed attachment
// never does), a page is drawn only when it comes near, and pages far away give their canvas back.
// So every page is shown, however long the PDF (Prüfrunde 5: the earlier limit of 30 left contracts without
// their last pages, on screen and in print).
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

// Printing: each page once as a compressed picture, about 200 dpi on A4 (sharp on paper, small in memory).
const PRINT_WIDTH = 1654;
const PRINT_QUALITY = 0.92;
// Pages are drawn at least this wide (device pixels), so they stay sharp when the window grows or on zoom.
const MIN_RENDER_WIDTH = 1400;
const MAX_RENDER_WIDTH = 2200;
// A page shaped like a long strip would otherwise need a huge canvas (memory, frozen tab; Prüfrunde 2, A14).
const MAX_RENDER_HEIGHT = 4000;
// How far outside the screen a page is drawn ahead, and kept.
const NEAR = "1200px 0px";

export interface PdfView {
  /**
   * Gives every page that is not hidden (inside `.page-hidden`) a picture for printing, next to its canvas;
   * the print layout shows the picture instead (styles.css). Pictures made once stay until the page is left,
   * so printing again is quick and the browser may print after this returns (iPhone). Every picture is
   * loaded when this returns. Throws when the PDF cannot be made ready; it is then left out of the print.
   */
  preparePrint(): Promise<void>;
  /**
   * Opens the PDF now, even far from the screen: afterwards every page has its place (`frame`), drawn only when
   * it comes near the screen. Throws when the PDF cannot be opened.
   */
  open(): Promise<void>;
  /** Frees everything (call it when the page is left). */
  dispose(): void;
}

/** Shows the PDF in `container`. `frame` may put each page's canvas into an element of its own (page n from 1). */
export function renderPdfPages(
  url: string,
  container: HTMLElement,
  onError: (err: unknown) => void,
  frame: (canvas: HTMLCanvasElement, n: number) => HTMLElement = (canvas) => canvas
): PdfView {
  let closed = false;
  let pageObserver: IntersectionObserver | null = null;
  let task: { destroy(): Promise<void> } | null = null;
  let printCopies: (() => Promise<void>) | null = null;
  let started: Promise<void> | null = null;
  const pictures: string[] = [];

  const start = async () => {
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    // Load the whole file at once: the file token in the URL expires after a few minutes,
    // so later range requests would fail.
    const loading = pdfjs.getDocument({ url, disableRange: true, disableStream: true, standardFontDataUrl: "/pdfjs/standard_fonts/" });
    task = loading;
    const doc = await loading.promise;
    if (closed) return;

    const cssWidth = Math.max(320, container.clientWidth || 800);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const drawn = new Set<HTMLCanvasElement>();
    const busy = new Set<HTMLCanvasElement>();

    const draw = async (canvas: HTMLCanvasElement, n: number) => {
      if (drawn.has(canvas) || busy.has(canvas)) return;
      busy.add(canvas);
      try {
        const page = await doc.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const target = Math.min(MAX_RENDER_WIDTH, Math.max(MIN_RENDER_WIDTH, cssWidth * dpr));
        const viewport = page.getViewport({ scale: Math.min(target / base.width, MAX_RENDER_HEIGHT / base.height) });
        if (closed) return;
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.aspectRatio = `${canvas.width} / ${canvas.height}`; // keeps its height once freed
        await page.render({ canvas, viewport }).promise;
        drawn.add(canvas);
      } finally {
        busy.delete(canvas);
      }
    };
    const free = (canvas: HTMLCanvasElement) => {
      if (!drawn.has(canvas)) return;
      drawn.delete(canvas);
      canvas.width = 0; // gives the memory back; the size stays thanks to aspect-ratio
      canvas.height = 0;
    };

    const first = (await doc.getPage(1)).getViewport({ scale: 1 });
    const pages: HTMLCanvasElement[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const canvas = document.createElement("canvas");
      canvas.className = "page-img";
      canvas.dataset.page = String(n);
      canvas.style.aspectRatio = `${first.width} / ${first.height}`; // until drawn: like page 1
      canvas.setAttribute("aria-label", `Seite ${n}`);
      pages.push(canvas);
    }
    container.append(...pages.map((canvas, i) => frame(canvas, i + 1)));
    pageObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const canvas = entry.target as HTMLCanvasElement;
        if (entry.isIntersecting) draw(canvas, Number(canvas.dataset.page)).catch(onError);
        else free(canvas);
      }
    }, { rootMargin: NEAR });
    pages.forEach((canvas) => pageObserver!.observe(canvas));

    // One page after the other on a single canvas of its own, so memory stays small however long the PDF
    // (Prüfrunde 5: holding every page drawn at screen size did not fit on an iPhone beyond about 30 pages).
    printCopies = async () => {
      const sheet = document.createElement("canvas");
      try {
        for (const canvas of pages) {
          if (closed) return;
          if (canvas.classList.contains("has-print-copy") || canvas.closest(".page-hidden")) continue;
          const page = await doc.getPage(Number(canvas.dataset.page));
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: Math.min(PRINT_WIDTH / base.width, MAX_RENDER_HEIGHT / base.height) });
          sheet.width = Math.floor(viewport.width);
          sheet.height = Math.floor(viewport.height);
          const ctx = sheet.getContext("2d")!;
          ctx.fillStyle = "#fff"; // JPEG has no transparency: a see-through page would turn black
          ctx.fillRect(0, 0, sheet.width, sheet.height);
          // "print": as pdf.js prints itself (form fields as printed), drawn in one go without waiting for screen frames
          await page.render({ canvas: sheet, viewport, intent: "print" }).promise;
          const blob = await new Promise<Blob | null>((resolve) => sheet.toBlob(resolve, "image/jpeg", PRINT_QUALITY));
          if (!blob) throw new Error("Seite ließ sich nicht für den Druck vorbereiten.");
          if (closed) return;
          const url = URL.createObjectURL(blob);
          pictures.push(url);
          const img = document.createElement("img");
          img.className = "page-img print-copy";
          img.alt = "";
          // Printing takes the page as it is at that moment and loads nothing more: a picture still loading
          // came out as a blank sheet, always the last page (Prüfrunde 6). So each one is waited for; only
          // loaded, not decoded ahead, which keeps memory as small as before.
          const loaded = new Promise<void>((resolve, reject) => {
            img.onload = () => resolve();
            img.onerror = () => reject(new Error("Seite ließ sich nicht für den Druck vorbereiten."));
          });
          img.src = url;
          canvas.after(img);
          await loaded;
          if (closed) return;
          canvas.classList.add("has-print-copy");
        }
      } finally {
        sheet.width = 0;
        sheet.height = 0;
      }
    };
  };
  const begin = () => (started ??= start());

  // The PDF itself is opened only once the place for it comes near the screen.
  const nearObserver = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    nearObserver.disconnect();
    begin().catch((err) => { if (!closed) onError(err); });
  }, { rootMargin: NEAR });
  nearObserver.observe(container);

  return {
    open() {
      nearObserver.disconnect();
      return begin();
    },
    async preparePrint() {
      // Also a collapsed attachment: the print layout shows it (styles.css), so its pages are needed (Prüfrunde 4).
      nearObserver.disconnect();
      // A PDF that cannot be made ready is left out of the print as a whole, as the message says; before, the
      // pages done until then were printed, and blank sheets for the rest (Prüfrunde 6). Tried again next time.
      try {
        await begin();
        await printCopies?.();
        container.classList.remove("print-failed");
      } catch (err) {
        container.classList.add("print-failed");
        throw err;
      }
    },
    dispose() {
      closed = true;
      nearObserver.disconnect();
      pageObserver?.disconnect();
      container.querySelectorAll("canvas").forEach((c) => { c.width = 0; c.height = 0; });
      pictures.forEach((u) => URL.revokeObjectURL(u));
      void task?.destroy();
    },
  };
}
