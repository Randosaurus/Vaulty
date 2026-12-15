// The marking screen (Schwärzen, NEXTSTEPS 1, step 2): the owner draws black boxes over the secrets of a letter marked
// "streng vertraulich". One page at a time, as large as the screen allows. One finger (or the mouse) draws a box, two
// fingers (or the mouse wheel) zoom and move the page. A tapped box gets corner handles and can be moved or removed.
// While a finger draws, the magnifier shows the spot under it. "Fertig" saves the boxes and lets the AI read the
// letter, which then gets every page only as a picture with the boxes burned in (redact.ts).
// Every page that could ever go to the AI is offered, also hidden ones (they may be shown again later). A mail's text
// comes first (Schritt 5): real text, no picture; the owner marks a secret passage like any text (mouse, or a long
// press on the phone) and taps "Schwärzen" below it. The passage itself is kept (text-redact.ts) and blacked out
// wherever it stands before the AI reads; a tap on a blacked passage offers "Aufheben".
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { getLetter, loadPages, isVisualPage, partOf, saveLetter, type Letter, type Page } from "../letters";
import { boxesOn, boxBetween, cleanRedactions, isUnopenablePdf, joinRedactions, moveBox, pullCorner, redactionPage, sameRedactions, type Corner, type Redaction } from "../redact-pure";
import { cleanRedactedTexts, secretRanges, titleWithoutPassages, MAX_REDACTED_TEXT, MAX_REDACTED_TEXTS, MIN_REDACTED_TEXT } from "../text-redact";
import { ConflictError } from "../api";
import { icon } from "../icons";
import { h, toast, errorMessage } from "../ui";
import * as session from "../session";

const LOUPE = 132; // size of the magnifier in screen pixels, as on the scan screen
/**
 * The page is drawn as large as it shows on screen (device pixels, zoom included), never shrunk or blown up by the
 * browser: that made letters look blurred and frayed (14.12.2026). At most this many pixels (iPhone canvas limit).
 */
const MAX_PIXELS = 12_000_000;
const MAX_ZOOM = 8;
/** A box smaller than this on screen (pixels) counts as a tap, not as a box. */
const MIN_BOX = 10;

/** One page to mark: a page of a photo or PDF (boxes), or the mail text (`text`, marked passages). */
interface Sheet { page: Page; n: number; key: string; label: string; text?: { header: string; body: string }; locked?: boolean }
type Pdf = { getPage(n: number): Promise<any>; numPages: number };
type Point = { x: number; y: number };

// One marking screen at a time; it closes when Vaulty locks or the page is left.
let closeOpen: (() => void) | null = null;
session.onLock(() => closeOpen?.());

/**
 * Opens the marking screen for a letter. Resolves true when the boxes were saved with "Fertig" (the letter is then
 * unread and gets read), false when the owner went back without saving.
 */
export function openMarking(id: string): Promise<boolean> {
  return new Promise((resolve) => {
    closeOpen?.();
    let done = false;
    let letter: Letter;
    let sheets: Sheet[] = [];
    let boxes: Redaction[] = [];
    let texts: string[] = []; // the marked passages of the mail text
    let changed = false;
    let index = 0;
    const seen = new Set<string>(); // pages shown on this screen ("Fertig" asks when one was never looked at)
    const sheetId = (s: Sheet) => (s.text ? "text" : s.key);
    let selected: Redaction | null = null;
    const pdfs = new Map<Page, Promise<Pdf>>();
    const loadings: { destroy(): Promise<void> }[] = [];
    let drawRun = 0;

    const stage = h("div", { class: "scan-stage mark-stage" });
    const counter = h("span", { class: "mark-counter muted" });
    const prev = h("button", { type: "button", class: "secondary icon-only", "aria-label": "Vorherige Seite", title: "Vorherige Seite", onclick: () => go(index - 1) }, icon("back"));
    const next = h("button", { type: "button", class: "secondary icon-only", "aria-label": "Nächste Seite", title: "Nächste Seite", onclick: () => go(index + 1) }, icon("chevron"));
    const remove = h("button", { type: "button", class: "secondary mark-remove", "aria-label": "Kasten entfernen", title: "Kasten entfernen", disabled: true, onclick: () => removeSelected() }, icon("trash"), h("span", {}, "Entfernen"));
    const finishButton = h("button", { type: "button", class: "primary", onclick: () => void finishMarking() }, "Fertig");
    const touch = window.matchMedia("(pointer: coarse)").matches;
    const hint = h("span", { class: "muted scan-hint" }, touch
      ? "Mit einem Finger Kästen über geheime Stellen ziehen, mit zwei Fingern zoomen und verschieben."
      : "Mit der Maus Kästen über geheime Stellen ziehen, mit dem Mausrad zoomen.");
    // the controls in one row: phone pages on the far left, the buttons on the right (15.12.2026)
    const controls = h("div", { class: "mark-controls" }, h("div", { class: "mark-nav" }, prev, counter, next), remove, finishButton);
    const bar = h("div", { class: "scan-bar mark-bar" }, hint, controls);
    const layer = h(
      "div",
      { class: "scan-layer mark-layer", role: "dialog", "aria-label": "Schwärzen" },
      h(
        "header",
        { class: "topbar" },
        h("button", { type: "button", class: "back scan-cancel", "aria-label": "Zurück", onclick: () => leaveAsked() }, icon("back"), h("span", {}, "Zurück")),
        h("h1", { class: "page-title" }, "Schwärzen")
      ),
      stage,
      bar
    );

    const close = (saved: boolean) => {
      if (done) return;
      done = true;
      layer.remove();
      window.removeEventListener("hashchange", leave);
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("selectionchange", onSelection);
      watcher.disconnect();
      if (closeOpen === leave) closeOpen = null;
      for (const task of loadings) void task.destroy();
      resolve(saved);
    };
    const leave = () => close(false);
    const leaveAsked = () => {
      if (changed && !confirm("Die Änderungen beim Schwärzen verwerfen?")) return;
      close(false);
    };
    closeOpen = leave;
    window.addEventListener("hashchange", leave);
    // iPhone: two fingers zoom the page here, never the whole web page around it
    for (const type of ["gesturestart", "gesturechange"]) layer.addEventListener(type, (ev) => ev.preventDefault());

    // ---------- the page on screen ----------
    const canvas = h("canvas", { class: "mark-canvas" });
    const overlay = h("div", { class: "mark-overlay" });
    const sheet = h("div", { class: "mark-sheet" }, canvas, overlay);
    const zoomer = h("div", { class: "mark-zoom" }, sheet);
    const loupe = h("canvas", { class: "scan-loupe", width: LOUPE, height: LOUPE, hidden: true });
    let zoom = { s: 1, tx: 0, ty: 0 };
    let base = { x: 0, y: 0, w: 0, h: 0 }; // where the unzoomed page sits in the stage, and its size

    const applyZoom = () => {
      zoomer.style.transform = `translate(${base.x + zoom.tx}px, ${base.y + zoom.ty}px) scale(${zoom.s})`;
      sheet.style.setProperty("--zoom", String(zoom.s));
    };
    // What the page on screen is drawn from: its height per width and a way to draw it `w` pixels wide.
    let source: { aspect: number; maxWidth: number; paint: (w: number) => Promise<HTMLCanvasElement> } | null = null;
    let paintRun = 0;
    let sharpTimer = 0;
    /** Draws the page anew in the size it shows now, so it is sharp at every size and zoom. */
    const sharpen = async () => {
      const src = source;
      if (!src || !base.w) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const fitArea = Math.floor(Math.sqrt(MAX_PIXELS / src.aspect));
      const w = Math.max(1, Math.min(Math.round(base.w * dpr * zoom.s), fitArea, src.maxWidth));
      if (canvas.width === w) return;
      const mine = ++paintRun;
      const off = await src.paint(w);
      if (mine !== paintRun || src !== source || done) { off.width = 0; return; }
      canvas.width = off.width;
      canvas.height = off.height;
      canvas.getContext("2d")!.drawImage(off, 0, 0);
      off.width = 0;
    };
    const sharpenSoon = () => {
      clearTimeout(sharpTimer);
      sharpTimer = window.setTimeout(() => void sharpen().catch(() => undefined), 180);
    };
    const fit = () => {
      if (!source) return;
      const pad = 16;
      const availW = stage.clientWidth - 2 * pad;
      const availH = stage.clientHeight - 2 * pad;
      if (availW <= 0 || availH <= 0) return;
      const shown = Math.min(availW, availH / source.aspect);
      base = { w: shown, h: shown * source.aspect, x: 0, y: 0 };
      base.x = (stage.clientWidth - base.w) / 2;
      base.y = (stage.clientHeight - base.h) / 2;
      sheet.style.width = `${base.w}px`;
      sheet.style.height = `${base.h}px`;
      zoom = { s: 1, tx: 0, ty: 0 };
      applyZoom();
      sharpenSoon();
    };
    const watcher = new ResizeObserver(fit);

    /** Keeps the page from wandering off: at least half of the stage stays covered by it, at 1× it sits centred. */
    const settle = () => {
      if (zoom.s <= 1.001) {
        zoom = { s: 1, tx: 0, ty: 0 };
        return;
      }
      const w = base.w * zoom.s, hh = base.h * zoom.s;
      const sw = stage.clientWidth, sh = stage.clientHeight;
      zoom.tx = Math.min(sw / 2 - base.x, Math.max(sw / 2 - base.x - w, zoom.tx));
      zoom.ty = Math.min(sh / 2 - base.y, Math.max(sh / 2 - base.y - hh, zoom.ty));
    };
    /** Zooms by `factor` so that the stage point `at` keeps showing the same spot of the page. */
    const zoomAt = (factor: number, at: Point) => {
      const s = Math.min(MAX_ZOOM, Math.max(1, zoom.s * factor));
      const cx = (at.x - base.x - zoom.tx) / zoom.s;
      const cy = (at.y - base.y - zoom.ty) / zoom.s;
      zoom = { s, tx: at.x - base.x - s * cx, ty: at.y - base.y - s * cy };
      settle();
      applyZoom();
      sharpenSoon();
    };

    const stagePoint = (ev: { clientX: number; clientY: number }): Point => {
      const r = stage.getBoundingClientRect();
      return { x: ev.clientX - r.left, y: ev.clientY - r.top };
    };
    /** The spot of the page under the pointer, as fractions of the page. */
    const pagePoint = (ev: { clientX: number; clientY: number }): Point => {
      const r = sheet.getBoundingClientRect();
      return { x: (ev.clientX - r.left) / r.width, y: (ev.clientY - r.top) / r.height };
    };

    // ---------- boxes ----------
    const current = () => sheets[index];
    const showBoxes = () => {
      const sh = current();
      if (!sh) return;
      overlay.replaceChildren(...boxesOn(boxes, sh.key).map((b) => {
        const el = h("div", { class: "mark-box" + (b === selected ? " selected" : "") });
        el.style.left = `${b.x * 100}%`;
        el.style.top = `${b.y * 100}%`;
        el.style.width = `${b.w * 100}%`;
        el.style.height = `${b.h * 100}%`;
        boxOf.set(el, b);
        if (b === selected) {
          for (const c of ["nw", "ne", "sw", "se"] as Corner[]) {
            const handle = h("div", { class: `mark-handle ${c}` });
            cornerOf.set(handle, c);
            el.append(handle);
          }
        }
        return el;
      }));
      remove.disabled = !selected;
    };
    const boxOf = new WeakMap<Element, Redaction>();
    const cornerOf = new WeakMap<Element, Corner>();
    const replace = (old: Redaction, now: Redaction) => {
      boxes = boxes.map((b) => (b === old ? now : b));
      if (selected === old) selected = now;
      changed = true;
    };
    const removeSelected = () => {
      if (!selected) return;
      boxes = boxes.filter((b) => b !== selected);
      selected = null;
      changed = true;
      showBoxes();
    };

    // ---------- magnifier (touch only: a mouse pointer does not hide the spot) ----------
    const magnify = (ev: PointerEvent) => {
      if (ev.pointerType !== "touch") return;
      const ctx = loupe.getContext("2d");
      if (!ctx) return;
      const p = pagePoint(ev);
      const shownWidth = base.w * zoom.s; // screen pixels of the page width right now
      const span = (LOUPE / 2) * (canvas.width / shownWidth); // canvas pixels: twice as large as on screen
      const cx = p.x * canvas.width, cy = p.y * canvas.height;
      ctx.fillStyle = "#888";
      ctx.fillRect(0, 0, LOUPE, LOUPE);
      ctx.drawImage(canvas, cx - span / 2, cy - span / 2, span, span, 0, 0, LOUPE, LOUPE);
      const k = LOUPE / span;
      ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
      for (const b of boxesOn(boxes, current().key)) {
        ctx.fillRect((b.x * canvas.width - (cx - span / 2)) * k, (b.y * canvas.height - (cy - span / 2)) * k, b.w * canvas.width * k, b.h * canvas.height * k);
      }
      ctx.strokeStyle = "#2f6bdb";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(LOUPE / 2, LOUPE / 2 - 14);
      ctx.lineTo(LOUPE / 2, LOUPE / 2 + 14);
      ctx.moveTo(LOUPE / 2 - 14, LOUPE / 2);
      ctx.lineTo(LOUPE / 2 + 14, LOUPE / 2);
      ctx.stroke();
      // always on the side the finger is not on
      const r = stage.getBoundingClientRect();
      loupe.classList.toggle("right", ev.clientX < r.left + r.width / 2);
      loupe.hidden = false;
    };

    // ---------- the mail text: mark a passage, then "Schwärzen" (Schritt 5) ----------
    const textView = h("div", { class: "mark-text" });
    const textAction = h("button", { type: "button", class: "primary mark-text-action", hidden: true });
    if (touch) controls.insertBefore(textAction, finishButton); // phone: in the bar, see showAction
    let pendingText = ""; // what "Schwärzen" takes
    let pendingRemove = 0; // number of the passage "Aufheben" takes back, 0 = none
    let hideTimer = 0;
    const onText = () => current()?.text !== undefined;
    /** The text with the marked passages as black spans (the same places the AI gets them blacked out). */
    const passages = (text: string) => {
      const out: (string | HTMLElement)[] = [];
      let from = 0;
      for (const r of secretRanges(text, texts)) {
        if (r.start < from) continue;
        out.push(text.slice(from, r.start), h("span", { class: "mark-secret", "data-n": String(r.n) }, text.slice(r.start, r.end)));
        from = r.end;
      }
      out.push(text.slice(from));
      return out;
    };
    const renderText = () => {
      const t = current()?.text;
      if (!t) return;
      const top = textView.scrollTop;
      textView.replaceChildren(
        h("div", { class: "mark-text-header" }, ...passages(t.header)),
        h("div", { class: "mark-text-body" }, ...passages(t.body || "(Diese Mail enthält keinen Nachrichtentext.)"))
      );
      textView.scrollTop = top;
    };
    /**
     * PC: the button right below the marked text (above it when there is no room). Phone: in the bar at the bottom,
     * because the phone's own menu (Kopieren, Nachschlagen) shows up above or below the text and covers it there.
     */
    const showAction = (label: string, rect: DOMRect) => {
      clearTimeout(hideTimer);
      textAction.textContent = label;
      textAction.hidden = false;
      if (touch) return;
      const s = stage.getBoundingClientRect();
      const bw = textAction.offsetWidth, bh = textAction.offsetHeight;
      let top = rect.bottom - s.top + 10;
      if (top + bh > s.height - 8) top = rect.top - s.top - bh - 10;
      const left = Math.min(Math.max(8, rect.left - s.left + rect.width / 2 - bw / 2), s.width - bw - 8);
      textAction.style.top = `${Math.max(8, top)}px`;
      textAction.style.left = `${left}px`;
    };
    // A tap on the button may end the selection before the click arrives: it goes a moment later.
    const hideActionSoon = () => {
      clearTimeout(hideTimer);
      hideTimer = window.setTimeout(() => { textAction.hidden = true; }, 300);
    };
    const onSelection = () => {
      if (!onText()) return;
      const sel = document.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) { if (!pendingRemove) hideActionSoon(); return; }
      const range = sel.getRangeAt(0);
      const text = sel.toString().trim();
      if (!textView.contains(range.commonAncestorContainer) || !text) { hideActionSoon(); return; }
      pendingText = text;
      pendingRemove = 0;
      showAction("Schwärzen", range.getBoundingClientRect());
    };
    document.addEventListener("selectionchange", onSelection);
    textView.addEventListener("scroll", () => {
      if (pendingRemove) { pendingRemove = 0; textAction.hidden = true; }
      else onSelection();
    });
    textView.addEventListener("click", (ev) => {
      const span = (ev.target as Element).closest(".mark-secret");
      if (!span || !document.getSelection()?.isCollapsed) return;
      pendingRemove = Number(span.getAttribute("data-n"));
      showAction("Aufheben", span.getBoundingClientRect());
    });
    // keeps the selection when the mouse presses the button
    textAction.addEventListener("pointerdown", (ev) => ev.preventDefault());
    textAction.addEventListener("click", () => {
      clearTimeout(hideTimer);
      textAction.hidden = true;
      if (pendingRemove) {
        texts = texts.filter((_, i) => i !== pendingRemove - 1);
        pendingRemove = 0;
      } else {
        const text = pendingText;
        if (text.length < MIN_REDACTED_TEXT) return toast(`Bitte mindestens ${MIN_REDACTED_TEXT} Zeichen markieren.`);
        if (text.length > MAX_REDACTED_TEXT) return toast(`Höchstens ${MAX_REDACTED_TEXT} Zeichen auf einmal.`);
        if (texts.length >= MAX_REDACTED_TEXTS) return toast(`Höchstens ${MAX_REDACTED_TEXTS} Stellen pro Mail.`);
        if (!texts.includes(text)) texts = [...texts, text];
      }
      changed = true;
      document.getSelection()?.removeAllRanges();
      renderText();
    });

    // ---------- pointer: one finger draws or adjusts, two fingers zoom ----------
    const pointers = new Map<number, Point>();
    type Gesture =
      | { kind: "draw"; start: Point; box: Redaction | null }
      | { kind: "corner"; corner: Corner; box: Redaction; before: Redaction }
      | { kind: "move"; from: Point; box: Redaction; before: Redaction; moved: boolean }
      | { kind: "pinch"; dist: number; s: number; mid: Point; tx: number; ty: number }
      | { kind: "none" };
    let gesture: Gesture = { kind: "none" };

    const pinchInfo = () => {
      const [a, b] = [...pointers.values()];
      return { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    };
    /** A second finger came: what the first one began is undone, the two fingers zoom. */
    const startPinch = () => {
      if (gesture.kind === "draw" && gesture.box) boxes = boxes.filter((b) => b !== (gesture as { box: Redaction }).box);
      if (gesture.kind === "corner" || gesture.kind === "move") replace(gesture.box, gesture.before);
      loupe.hidden = true;
      const { dist, mid } = pinchInfo();
      gesture = { kind: "pinch", dist, s: zoom.s, mid, tx: zoom.tx, ty: zoom.ty };
      showBoxes();
    };

    stage.addEventListener("pointerdown", (ev) => {
      if (!current() || onText() || !canvas.width) return;
      if (ev.pointerType === "mouse" && ev.button !== 0) return;
      ev.preventDefault();
      // keeps the moves coming when the finger leaves the page; not essential, so a refusal changes nothing
      try { stage.setPointerCapture(ev.pointerId); } catch { /* pointer already gone */ }
      pointers.set(ev.pointerId, stagePoint(ev));
      if (pointers.size === 2) return startPinch();
      if (pointers.size > 2) return;
      const target = ev.target as Element;
      const corner = cornerOf.get(target);
      if (corner && selected) {
        gesture = { kind: "corner", corner, box: selected, before: selected };
        magnify(ev);
        return;
      }
      const hit = boxOf.get(target.closest(".mark-box") ?? target);
      if (hit) {
        selected = hit;
        gesture = { kind: "move", from: pagePoint(ev), box: hit, before: hit, moved: false };
        showBoxes();
        return;
      }
      selected = null;
      gesture = { kind: "draw", start: pagePoint(ev), box: null };
      showBoxes();
      magnify(ev);
    });
    stage.addEventListener("pointermove", (ev) => {
      if (!pointers.has(ev.pointerId)) return;
      pointers.set(ev.pointerId, stagePoint(ev));
      const g = gesture;
      if (g.kind === "pinch") {
        if (pointers.size < 2) return;
        const { dist, mid } = pinchInfo();
        // from the state at the start of the pinch: the spot under the first midpoint follows the fingers
        zoom = { s: g.s, tx: g.tx, ty: g.ty };
        const cx = (g.mid.x - base.x - g.tx) / g.s;
        const cy = (g.mid.y - base.y - g.ty) / g.s;
        const s = Math.min(MAX_ZOOM, Math.max(1, g.s * (dist / g.dist)));
        zoom = { s, tx: mid.x - base.x - s * cx, ty: mid.y - base.y - s * cy };
        settle();
        applyZoom();
        return;
      }
      if (g.kind === "draw") {
        const box = boxBetween(current().key, g.start, pagePoint(ev));
        if (g.box) replace(g.box, box);
        else {
          boxes = [...boxes, box];
          changed = true;
        }
        g.box = box;
        selected = null;
        showBoxes();
        magnify(ev);
      } else if (g.kind === "corner") {
        const box = pullCorner(g.box, g.corner, pagePoint(ev));
        replace(g.box, box);
        g.box = box;
        showBoxes();
        magnify(ev);
      } else if (g.kind === "move") {
        const at = pagePoint(ev);
        const box = moveBox(g.before, at.x - g.from.x, at.y - g.from.y);
        replace(g.box, box);
        g.box = box;
        g.moved = true;
        showBoxes();
        magnify(ev);
      }
    });
    const lift = (ev: PointerEvent) => {
      if (!pointers.delete(ev.pointerId)) return;
      loupe.hidden = true;
      const g = gesture;
      if (g.kind === "draw" && g.box) {
        // too small to be meant as a box: a tap on the page
        const r = sheet.getBoundingClientRect();
        if (g.box.w * r.width < MIN_BOX || g.box.h * r.height < MIN_BOX) {
          boxes = boxes.filter((b) => b !== g.box);
        } else {
          selected = g.box;
        }
        showBoxes();
      }
      // after a pinch the last finger only ends it, it draws nothing; the page is drawn sharp for the new zoom
      if (g.kind === "pinch") sharpenSoon();
      gesture = { kind: "none" };
    };
    stage.addEventListener("pointerup", lift);
    stage.addEventListener("pointercancel", lift);
    stage.addEventListener("wheel", (ev) => {
      if (onText() || !canvas.width) return;
      ev.preventDefault();
      zoomAt(Math.exp(-ev.deltaY * 0.0015), stagePoint(ev));
    }, { passive: false });

    // PC: Entf removes the chosen box, the arrow keys turn the pages. Captured here, so the letter behind is not
    // switched instead (browse.ts also stays still while a .scan-layer is open).
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Delete" || ev.key === "Backspace") {
        if (selected) { ev.preventDefault(); removeSelected(); }
      } else if ((ev.key === "ArrowLeft" || ev.key === "ArrowRight") && !(onText() && ev.shiftKey)) {
        // Shift+arrow on the mail text widens the selection instead
        ev.preventDefault();
        ev.stopPropagation();
        go(index + (ev.key === "ArrowLeft" ? -1 : 1));
      }
    };
    window.addEventListener("keydown", onKey, true);

    // ---------- drawing a page ----------
    const pdfOf = (p: Page): Promise<Pdf> => {
      let doc = pdfs.get(p);
      if (!doc) {
        doc = import("pdfjs-dist").then((pdfjs) => {
          pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
          const task = pdfjs.getDocument({ data: p.bytes.slice(), standardFontDataUrl: "/pdfjs/standard_fonts/" });
          loadings.push(task);
          return task.promise as Promise<Pdf>;
        });
        pdfs.set(p, doc);
      }
      return doc;
    };
    const blank = (w: number, h: number) => {
      const off = document.createElement("canvas");
      off.width = Math.max(1, Math.round(w));
      off.height = Math.max(1, Math.round(h));
      const ctx = off.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, off.width, off.height);
      return { off, ctx };
    };
    const drawSheet = async (sh: Sheet) => {
      const mine = ++drawRun;
      let next: typeof source;
      if (sh.page.mime === "application/pdf") {
        const page = await (await pdfOf(sh.page)).getPage(sh.n);
        // the same view as for the AI (redact.ts) and on screen (pdfview.ts): turned as the PDF says
        const b = page.getViewport({ scale: 1 });
        next = {
          aspect: b.height / b.width,
          maxWidth: 6000,
          paint: async (w) => {
            const viewport = page.getViewport({ scale: w / b.width });
            const { off } = blank(viewport.width, viewport.height);
            await page.render({ canvas: off, viewport }).promise;
            return off;
          },
        };
      } else {
        // through an <img>: turned exactly as Vaulty shows it and as it goes to the AI (redact.ts)
        const url = URL.createObjectURL(new Blob([sh.page.bytes], { type: sh.page.mime }));
        const img = new Image();
        try {
          img.src = url;
          await img.decode();
        } finally {
          URL.revokeObjectURL(url);
        }
        next = {
          aspect: img.naturalHeight / img.naturalWidth,
          maxWidth: img.naturalWidth, // larger would only blow it up
          paint: async (w) => {
            const { off, ctx } = blank(w, w * (img.naturalHeight / img.naturalWidth));
            ctx.imageSmoothingQuality = "high";
            ctx.drawImage(img, 0, 0, off.width, off.height);
            return off;
          },
        };
      }
      if (mine !== drawRun || done) return;
      source = next;
      canvas.width = 0; // the last page's picture goes; the new one comes at the size it shows
      fit();
      clearTimeout(sharpTimer);
      await sharpen();
      showBoxes();
    };
    const go = (to: number) => {
      if (to < 0 || to >= sheets.length || gesture.kind !== "none") return;
      index = to;
      seen.add(sheetId(sheets[to]));
      selected = null;
      remove.disabled = true;
      counter.textContent = `${index + 1} / ${sheets.length}`;
      prev.disabled = index === 0;
      next.disabled = index === sheets.length - 1;
      textAction.hidden = true;
      pendingRemove = 0;
      remove.hidden = onText(); // the mail text has no boxes to remove
      if (onText()) {
        hint.textContent = current().label + " · Geheime Stelle markieren, dann „Schwärzen“.";
        drawRun++; // a page still being drawn is not shown any more
        source = null;
        stage.replaceChildren(...(touch ? [textView] : [textView, textAction]));
        textView.scrollTop = 0;
        renderText();
        return;
      }
      if (current().locked) {
        hint.textContent = current().label;
        drawRun++;
        source = null;
        canvas.width = 0; // no boxes on it
        remove.hidden = true;
        stage.replaceChildren(h("p", { class: "muted mark-locked" },
          `${current().label} hat ein Passwort oder ist beschädigt. Vaulty kann die Datei nicht öffnen, sie geht nicht an die KI.`));
        return;
      }
      if (!stage.contains(zoomer)) stage.replaceChildren(zoomer, loupe);
      hint.textContent = current().label + " · " + (touch
        ? "Mit einem Finger Kästen ziehen, mit zwei Fingern zoomen und verschieben."
        : "Mit der Maus Kästen ziehen, mit dem Mausrad zoomen.");
      overlay.replaceChildren();
      drawSheet(current()).catch((err) => toast("Seite lässt sich nicht anzeigen: " + errorMessage(err)));
    };

    // ---------- Fertig ----------
    const finishMarking = async () => {
      if (finishButton.disabled) return;
      finishButton.disabled = true;
      try {
        const fresh = await getLetter(id);
        if (done) return;
        if (fresh.metaBroken) throw new Error("Die Angaben dieses Briefs lassen sich nicht öffnen.");
        // Blacked out on another device meanwhile (Prüfrunde 8): its boxes and passages are never dropped. Changed here
        // too: both are kept (an extra box only blacks out more); else the screen simply takes the newer state.
        const theirBoxes = cleanRedactions(fresh.meta.redactions);
        const theirTexts = cleanRedactedTexts(fresh.meta.redacted_text);
        const markedElsewhere = !sameRedactions(theirBoxes, cleanRedactions(letter.meta.redactions)) ||
          theirTexts.join("\u0000") !== cleanRedactedTexts(letter.meta.redacted_text).join("\u0000");
        // A page came meanwhile (another device): it has no boxes yet. Shown here too before anything is read.
        const pageCame = fresh.record.pages.length !== letter.record.pages.length;
        if (markedElsewhere || pageCame) {
          if (markedElsewhere && changed) {
            boxes = joinRedactions(boxes, theirBoxes);
            texts = cleanRedactedTexts([...texts, ...theirTexts]);
          }
          toast(markedElsewhere ? "Inzwischen wurde auf einem anderen Gerät geschwärzt. Bitte prüfen." : "Inzwischen ist eine Seite dazugekommen. Bitte prüfen.");
          await load(fresh);
          return;
        }
        const status = fresh.record.ai_status;
        // Read already: new boxes only count once it is read again, which replaces the corrections made by hand.
        if (status === "done" && changed && !confirm("Die KI liest den Brief danach neu. Deine Korrekturen an diesem Brief werden dabei überschrieben.")) return;
        if (status === "done" && !changed) return close(false);
        // Made confidential afterwards (Schritt 6): read before without boxes (a model, but no confidential reading).
        // Said plainly, the AI has seen it once; from now on only blacked out, and its reading replaces the details.
        if (status === "waiting" && fresh.meta.ai_model && !fresh.meta.confidential &&
          !confirm("Die KI hat diesen Brief schon ungeschwärzt gelesen. Ab jetzt bekommt sie ihn nur geschwärzt und liest ihn neu. Deine Korrekturen an diesem Brief werden dabei überschrieben.")) return;
        // Read blacked out before and waiting again (a page was added): read anew, as with new boxes (Prüfrunde 8).
        if (status === "waiting" && fresh.meta.ai_model && fresh.meta.confidential &&
          !confirm("Die KI liest den Brief danach neu. Deine Korrekturen an diesem Brief werden dabei überschrieben.")) return;
        // Never read, but filled in by hand while waiting (or after a reading that failed): the reading replaces
        // it. Only what an import never sets counts (Prüfrunde 9).
        const filledIn = !!(fresh.meta.summary.trim() || fresh.meta.facts.length || fresh.meta.keywords.trim() || fresh.pub.deadline);
        if (status === "waiting" && !fresh.meta.ai_model && filledIn &&
          !confirm("Die KI liest den Brief danach. Deine Einträge an diesem Brief werden dabei überschrieben.")) return;
        // Nothing blacked out: the AI would get the whole letter. Only on purpose, never by a tap too early.
        if (!cleanRedactions(boxes).length && !cleanRedactedTexts(texts).length) {
          if (!confirm("Keine Stelle geschwärzt. Trotzdem ablegen?")) return;
        } else {
          // A page never looked at may still hold a secret (several pages, mail attachments). A page with boxes or
          // marked passages counts as looked at, also from an earlier visit. "Nein" shows the first such page.
          const open = sheets.findIndex((s) => !s.locked && !seen.has(sheetId(s)) && (s.text ? !texts.length : !boxes.some((b) => b.page === s.key)));
          if (open >= 0 && !confirm("Noch nicht alle Seiten angesehen. Trotzdem ablegen?")) return go(open);
        }
        const meta = { ...fresh.meta, confidential: true, redactions: cleanRedactions(boxes), redacted_text: cleanRedactedTexts(texts) };
        // The server sees the title (an imported mail's subject until the AI has read it): no marked passage in it.
        const pub = { ...fresh.pub, title: titleWithoutPassages(fresh.pub.title, meta.redacted_text) };
        // Unread from now on (a letter being read elsewhere right now reads again with these boxes: its save fails).
        await saveLetter(fresh, pub, meta, status === "processing" ? undefined : { ai_status: "pending", ai_error: "" });
        close(true);
      } catch (err) {
        toast(err instanceof ConflictError ? "Der Brief wurde inzwischen geändert. Bitte nochmal auf „Fertig“ tippen." : "Speichern nicht möglich: " + errorMessage(err));
      } finally {
        finishButton.disabled = false;
      }
    };

    // ---------- start ----------
    const load = async (l: Letter) => {
      letter = l;
      const all = await loadPages(l);
      const list: Sheet[] = [];
      // the mail text first, as in the letter (Schritt 5)
      const mailPage = all.find((p) => p.mailText);
      if (mailPage?.mailText) list.push({ page: mailPage, n: 0, key: "", label: "Mailtext", text: mailPage.mailText });
      let own = 0;
      for (const p of all) {
        if (p.blocked || p.mailBody || p.mailText || !isVisualPage(p) || p.stored === undefined) continue;
        const part = partOf(all, p);
        const name = p.filename ? `„${p.filename}“` : "";
        let count = 1;
        if (p.mime === "application/pdf") {
          try {
            count = (await pdfOf(p)).numPages;
          } catch (err) {
            if (!isUnopenablePdf(err)) throw err;
            // A password or no real PDF (Prüfrunde 8): shown as a note, the rest of the letter stays markable.
            // Nothing of it goes to the AI (ai.ts leaves it out the same way).
            list.push({ page: p, n: 0, key: `locked:${p.stored}:${part}`, label: name || "Dieses PDF", locked: true });
            continue;
          }
        }
        for (let n = 1; n <= count; n++) {
          const label = name ? (count > 1 ? `${name}, Seite ${n}` : name) : `Seite ${++own}`;
          list.push({ page: p, n, key: redactionPage(p.stored, part, n), label });
        }
      }
      if (done) return;
      sheets = list;
      if (!changed) {
        boxes = cleanRedactions(l.meta.redactions);
        texts = cleanRedactedTexts(l.meta.redacted_text);
      }
      if (!sheets.length) {
        stage.replaceChildren(h("p", { class: "muted" }, "Dieser Brief hat keine Seite, die sich schwärzen lässt."));
        return;
      }
      stage.replaceChildren(zoomer, loupe);
      watcher.observe(stage);
      go(Math.min(index, sheets.length - 1));
    };

    document.body.append(layer);
    stage.replaceChildren(h("div", { class: "spinner-box" }, h("div", { class: "spinner" }), h("p", {}, "Seiten werden geladen …")));
    getLetter(id)
      .then(load)
      .catch((err) => {
        toast("Schwärzen lässt sich nicht öffnen: " + errorMessage(err));
        close(false);
      });
  });
}
