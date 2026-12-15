// Vollbild (NEXTSTEPS 4, 15.12.2026): the original large, on top of the letter page.
// Phone: the whole screen, the page as wide as the screen, one finger scrolls, two fingers zoom and move,
// a double tap zooms in and out. PC: the window, starting at 100 % (an A4 page as large as the paper),
// − / + / 100 % / Seitenbreite, Ctrl + mouse wheel, arrow keys, Esc.
// Pages are drawn as sharp as they show (a PDF page anew after zooming) and only near the screen; far pages give
// their memory back. Everything stays on this device; it closes when Vaulty locks or the page is left.
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { icon } from "../icons";
import { h, toast, errorMessage } from "../ui";
import * as session from "../session";

export type Frame = { x: number; y: number; w: number; h: number };

/** One file of the letter as shown on the letter page: a PDF (some pages left out) or a picture. */
export interface FullSource {
  bytes: Uint8Array<ArrayBuffer>;
  mime: string;
  /** pages of a PDF left out (hidden on the letter page), counted from 1 */
  skip?: readonly number[];
  /** red frames around blacked-out places on page n, as parts of the page (Schwärzen) */
  frames: (n: number) => Frame[];
}

/** 100 %: a PDF page as large as on paper (1 pt = 1/72 inch, the screen has 96 css pixels per inch). */
const CSS_PER_PT = 96 / 72;
/** A picture has no paper size of its own: at 100 % it is as wide as an A4 page. */
const PICTURE_WIDTH = 794;
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 6;
/** A page is drawn at most this large (device pixels; the iPhone refuses bigger canvases). */
const MAX_PIXELS = 12_000_000;
/** How far outside the screen a page is drawn ahead, and kept. */
const NEAR = "800px 800px";
/** Space above the first page (and around the pages), as in styles.css .full-column. */
const PAD = 16;

type Doc = { getPage(n: number): Promise<any>; numPages: number };
interface Sheet {
  src: FullSource;
  n: number;
  /** css pixels wide at 100 % */
  base: number;
  /** height per width */
  aspect: number;
  wrap: HTMLElement;
  /** the picture, or the drawn PDF page (replaced when drawn anew) */
  view: HTMLElement;
  doc?: Doc;
  /** device pixels the PDF page is drawn with now, 0 = not drawn */
  drawnWidth: number;
  task?: { cancel(): void };
}

let closeOpen: (() => void) | null = null;
session.onLock(() => closeOpen?.());

/** Opens the full view at page `start.n` of source `start.source`. */
export function openFullView(sources: FullSource[], start: { source: number; n: number }): void {
  closeOpen?.();
  const touch = window.matchMedia("(pointer: coarse)").matches;
  const urls: string[] = [];
  // the loading tasks free their PDFs (an opened PDF itself has no destroy in pdf.js 6, Prüfrunde 8)
  const loadings: { destroy(): Promise<void> }[] = [];
  const sheets: Sheet[] = [];
  let closed = false;
  let zoom = 1;
  let fit = 1;

  // ---------- layer ----------
  const counter = h("span", { class: "full-counter" });
  const percent = h("span", { class: "full-percent" });
  const tool = (label: string, content: Node | string, onclick: () => void) =>
    h("button", { type: "button", class: "full-btn", title: label, "aria-label": label, onclick }, content);
  const zoomTools = touch
    ? null
    : h("div", { class: "full-tools" },
        tool("Verkleinern", icon("minus"), () => zoomBy(1 / 1.25)),
        percent,
        tool("Vergrößern", icon("plus"), () => zoomBy(1.25)),
        tool("Originalgröße (100 %)", "Originalgröße", () => setZoom(1)),
        tool("Seitenbreite", "Seitenbreite", () => setZoom(fit)));
  const bar = h("div", { class: "full-bar" },
    tool("Schließen", icon("close", 22), () => close()), counter, zoomTools);
  const column = h("div", { class: "full-column" });
  const scroller = h("div", { class: "full-scroller" }, column);
  const layer = h("div", { class: "full-layer", role: "dialog", "aria-label": "Vollbild" }, bar, scroller);
  scroller.append(h("div", { class: "spinner-box" }, h("div", { class: "spinner" })));
  document.body.append(layer);

  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const sheet = sheets.find((s) => s.wrap === entry.target);
      if (!sheet?.doc) continue;
      if (entry.isIntersecting) void draw(sheet);
      else free(sheet);
    }
  }, { root: scroller, rootMargin: NEAR });

  const close = () => {
    if (closed) return;
    closed = true;
    layer.remove();
    observer.disconnect();
    clearTimeout(sharpTimer);
    for (const s of sheets) { s.task?.cancel(); free(s); }
    for (const task of loadings) void task.destroy();
    urls.forEach((u) => URL.revokeObjectURL(u));
    window.removeEventListener("hashchange", close);
    window.removeEventListener("keydown", onKey, true);
    if (closeOpen === close) closeOpen = null;
  };
  closeOpen = close;
  window.addEventListener("hashchange", close);
  // iPhone: two fingers zoom the page here, never the whole web page around it
  for (const type of ["gesturestart", "gesturechange"]) layer.addEventListener(type, (ev) => ev.preventDefault());

  // ---------- drawing ----------
  const cssWidth = (s: Sheet) => s.base * zoom;
  const dpr = () => Math.min(window.devicePixelRatio || 1, 3);
  const wantedWidth = (s: Sheet) => Math.max(1, Math.floor(Math.min(cssWidth(s) * dpr(), Math.sqrt(MAX_PIXELS / s.aspect))));
  const free = (s: Sheet) => {
    if (!s.doc || !s.drawnWidth) return;
    s.task?.cancel();
    const c = s.view as HTMLCanvasElement;
    c.width = 0; // gives the memory back; the place keeps its size (set on the wrapper)
    c.height = 0;
    s.drawnWidth = 0;
  };
  const draw = async (s: Sheet) => {
    if (!s.doc || closed) return;
    const width = wantedWidth(s);
    // drawn already about this size: enough (no flicker for a small zoom step)
    if (s.drawnWidth && Math.abs(s.drawnWidth - width) / width < 0.15) return;
    s.task?.cancel();
    const page = await s.doc.getPage(s.n);
    if (closed) return;
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: width / base.width });
    // drawn on a canvas of its own and swapped in when done: the old one stays on screen meanwhile
    const canvas = h("canvas", { class: "full-page-img" }) as HTMLCanvasElement;
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const task = page.render({ canvas, viewport });
    s.task = task;
    try {
      await task.promise;
    } catch {
      canvas.width = 0;
      canvas.height = 0;
      return; // cancelled (zoomed again, left the screen, closed)
    }
    if (closed || s.task !== task) { canvas.width = 0; canvas.height = 0; return; }
    const old = s.view as HTMLCanvasElement;
    old.replaceWith(canvas);
    old.width = 0;
    old.height = 0;
    s.view = canvas;
    s.drawnWidth = canvas.width;
  };
  let sharpTimer = 0;
  /** After zooming, pages near the screen are drawn anew in their new size. */
  const sharpenSoon = () => {
    clearTimeout(sharpTimer);
    sharpTimer = window.setTimeout(() => {
      const box = scroller.getBoundingClientRect();
      for (const s of sheets) {
        const r = s.wrap.getBoundingClientRect();
        if (r.bottom > box.top - 800 && r.top < box.bottom + 800) void draw(s);
      }
    }, 200);
  };

  // ---------- zoom ----------
  const layout = () => {
    for (const s of sheets) {
      const w = cssWidth(s);
      s.wrap.style.width = `${w}px`;
      s.wrap.style.height = `${w * s.aspect}px`;
    }
    percent.textContent = `${Math.round(zoom * 100)} %`;
  };
  /** The page and the place on it under the point (x, y) on screen. */
  const spotAt = (x: number, y: number) => {
    let best = sheets[0];
    let dist = Infinity;
    for (const s of sheets) {
      const r = s.wrap.getBoundingClientRect();
      const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      if (d < dist) { dist = d; best = s; }
      if (!d) break;
    }
    const r = best.wrap.getBoundingClientRect();
    return { sheet: best, fx: (x - r.left) / r.width, fy: (y - r.top) / r.height };
  };
  /** Zoom so that the place `spot` ends up at (x, y) on screen. */
  const zoomTo = (z: number, spot: ReturnType<typeof spotAt>, x: number, y: number) => {
    zoom = Math.min(MAX_ZOOM, Math.max(Math.min(MIN_ZOOM, fit), z));
    layout();
    const r = spot.sheet.wrap.getBoundingClientRect();
    scroller.scrollLeft += r.left + spot.fx * r.width - x;
    scroller.scrollTop += r.top + spot.fy * r.height - y;
    sharpenSoon();
  };
  const middle = () => {
    const r = scroller.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };
  const setZoom = (z: number) => {
    if (!sheets.length) return;
    const m = middle();
    zoomTo(z, spotAt(m.x, m.y), m.x, m.y);
  };
  const zoomBy = (f: number) => setZoom(zoom * f);

  // PC: Ctrl + mouse wheel zooms around the mouse
  scroller.addEventListener("wheel", (ev) => {
    if (!ev.ctrlKey || !sheets.length) return;
    ev.preventDefault();
    zoomTo(zoom * Math.exp(-ev.deltaY * 0.0025), spotAt(ev.clientX, ev.clientY), ev.clientX, ev.clientY);
  }, { passive: false });

  // Phone: two fingers zoom and move; one finger scrolls as usual; a double tap zooms in or back to the width
  let pinch: { dist: number; zoom: number; spot: ReturnType<typeof spotAt> } | null = null;
  let tap: { t: number; x: number; y: number; moved: boolean } | null = null;
  let lastTap: { t: number; x: number; y: number } | null = null;
  const two = (ev: TouchEvent) => {
    const [a, b] = [ev.touches[0], ev.touches[1]];
    return { dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
  };
  scroller.addEventListener("touchstart", (ev) => {
    if (!sheets.length) return;
    if (ev.touches.length === 2) {
      const t = two(ev);
      pinch = { dist: t.dist, zoom, spot: spotAt(t.x, t.y) };
      tap = null;
    } else if (ev.touches.length === 1) {
      tap = { t: Date.now(), x: ev.touches[0].clientX, y: ev.touches[0].clientY, moved: false };
    } else {
      tap = null;
    }
  }, { passive: true });
  scroller.addEventListener("touchmove", (ev) => {
    if (pinch && ev.touches.length === 2) {
      ev.preventDefault();
      const t = two(ev);
      zoomTo(pinch.zoom * (t.dist / pinch.dist), pinch.spot, t.x, t.y);
    } else if (tap && ev.touches.length === 1) {
      const p = ev.touches[0];
      if (Math.hypot(p.clientX - tap.x, p.clientY - tap.y) > 10) tap.moved = true;
    }
  }, { passive: false });
  scroller.addEventListener("touchend", (ev) => {
    if (ev.touches.length < 2) pinch = null;
    if (!tap || ev.touches.length) return;
    const now = Date.now();
    const quick = !tap.moved && now - tap.t < 300;
    if (quick && lastTap && now - lastTap.t < 350 && Math.hypot(tap.x - lastTap.x, tap.y - lastTap.y) < 40) {
      ev.preventDefault();
      zoomTo(zoom > fit * 1.3 ? fit : fit * 2.5, spotAt(tap.x, tap.y), tap.x, tap.y);
      lastTap = null;
    } else {
      lastTap = quick ? { t: now, x: tap.x, y: tap.y } : null;
    }
    tap = null;
  });

  // ---------- page counter, keys ----------
  const current = () => {
    const m = middle();
    return sheets.indexOf(spotAt(m.x, m.y).sheet);
  };
  const showCounter = () => { if (sheets.length) counter.textContent = `${current() + 1} / ${sheets.length}`; };
  scroller.addEventListener("scroll", showCounter, { passive: true });
  const goTo = (i: number) => {
    const s = sheets[Math.max(0, Math.min(sheets.length - 1, i))];
    if (s) scroller.scrollTop += s.wrap.getBoundingClientRect().top - scroller.getBoundingClientRect().top - PAD;
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); close(); return; }
    if (!sheets.length) return;
    if (ev.key === "ArrowDown" || ev.key === "PageDown" || ev.key === "ArrowRight") { ev.preventDefault(); goTo(current() + 1); }
    else if (ev.key === "ArrowUp" || ev.key === "PageUp" || ev.key === "ArrowLeft") { ev.preventDefault(); goTo(current() - 1); }
    else if (ev.key === "+" || ev.key === "=") { ev.preventDefault(); zoomBy(1.25); }
    else if (ev.key === "-") { ev.preventDefault(); zoomBy(1 / 1.25); }
  };
  window.addEventListener("keydown", onKey, true);

  // ---------- open the pages ----------
  const build = async () => {
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    let startSheet: Sheet | null = null;
    for (const [i, src] of sources.entries()) {
      if (closed) return;
      const url = URL.createObjectURL(new Blob([src.bytes], { type: src.mime }));
      urls.push(url);
      const add = (n: number, base: number, aspect: number, view: HTMLElement, doc?: Doc) => {
        const frames = src.frames(n).map((b) => {
          const f = h("div", { class: "redact-box" });
          // set one by one: a style attribute would be refused by the page's security rules (CSP)
          Object.assign(f.style, { left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` });
          return f;
        });
        const wrap = h("div", { class: "full-page" }, view, ...frames);
        const sheet: Sheet = { src, n, base, aspect, wrap, view, doc, drawnWidth: 0 };
        sheets.push(sheet);
        if (i === start.source && (n === start.n || !startSheet)) startSheet = sheet;
      };
      try {
        if (src.mime === "application/pdf") {
          const task = pdfjs.getDocument({ url, disableRange: true, disableStream: true, standardFontDataUrl: "/pdfjs/standard_fonts/" });
          loadings.push(task);
          const doc = (await task.promise) as unknown as Doc;
          for (let n = 1; n <= doc.numPages; n++) {
            if (src.skip?.includes(n)) continue;
            const vp = (await doc.getPage(n)).getViewport({ scale: 1 });
            add(n, vp.width * CSS_PER_PT, vp.height / vp.width, h("canvas", { class: "full-page-img" }), doc);
          }
        } else {
          const img = h("img", { class: "full-page-img", src: url, alt: "" }) as HTMLImageElement;
          await img.decode().catch(() => undefined);
          const aspect = img.naturalWidth ? img.naturalHeight / img.naturalWidth : Math.SQRT2;
          add(1, PICTURE_WIDTH, aspect, img);
        }
      } catch (err) {
        if (closed) return; // closed meanwhile: the freed PDF fails, nothing to say
        toast("Eine Seite lässt sich nicht anzeigen: " + errorMessage(err));
      }
    }
    if (closed) return;
    if (!sheets.length) { close(); return; }
    sheets.forEach((s, i) => s.wrap.setAttribute("aria-label", `Seite ${i + 1}`));
    column.replaceChildren(...sheets.map((s) => s.wrap));
    scroller.replaceChildren(column);
    // Seitenbreite: the widest page fits the screen
    const room = scroller.clientWidth - 2 * PAD;
    fit = Math.max(0.05, room / Math.max(...sheets.map((s) => s.base)));
    zoom = touch ? fit : 1;
    layout();
    sheets.forEach((s) => observer.observe(s.wrap));
    if (startSheet) goTo(sheets.indexOf(startSheet));
    showCounter();
  };
  build().catch((err) => {
    toast("Vollbild lässt sich nicht öffnen: " + errorMessage(err));
    close();
  });
}
