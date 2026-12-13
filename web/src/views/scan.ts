// The scan screen: one photo becomes one page. Shows the finished scan before anything is kept, with
// "Ecken" (drag the four corners of the sheet yourself) and the switch "Papier weiß". Used by
// "Brief hinzufügen" and "Seite anhängen". The photo itself is dropped, only the scan is handed back.
import { openScan, type ScanSession, type WhitenMode } from "../scan";
import type { Pt, Quad } from "../scan-pure";
import { icon } from "../icons";
import { h } from "../ui";
import * as session from "../session";

const SVG = "http://www.w3.org/2000/svg";
const LOUPE = 132; // size of the magnifier in screen pixels

// One scan screen at a time; it closes when Vaulty locks or the page is left.
let closeOpen: (() => void) | null = null;
session.onLock(() => closeOpen?.());

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

/** True when the four points form a proper four-sided shape (no side crosses another). */
function convex(q: Pt[]): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const c = q[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1) return false;
    if (sign && Math.sign(cross) !== sign) return false;
    sign = Math.sign(cross);
  }
  return true;
}

/**
 * Opens the scan screen for one photo. Resolves with the scanned page (JPEG) or with null when the
 * user discards it; rejects when the picture cannot be read.
 */
export function scanPage(file: File, label = ""): Promise<File | null> {
  return new Promise((resolve, reject) => {
    closeOpen?.();
    let scan: ScanSession | null = null;
    let quad: Quad;
    let trim = true; // false while the whole picture is taken as the page
    let mode: WhitenMode = "auto";
    let whitened = false;
    let result: { file: File; url: string } | null = null;
    let run = 0; // a newer render wins over an older one that is still on its way
    let done = false;
    let unwatch: (() => void) | null = null;

    const stage = h("div", { class: "scan-stage" });
    const bar = h("div", { class: "scan-bar" });
    const layer = h(
      "div",
      { class: "scan-layer", role: "dialog", "aria-label": "Seite scannen" },
      h(
        "header",
        { class: "topbar" },
        h("button", { type: "button", class: "back scan-cancel", "aria-label": "Verwerfen", onclick: () => finish(null) }, icon("back"), h("span", {}, "Verwerfen")),
        h("h1", { class: "page-title" }, label)
      ),
      stage,
      bar
    );

    const finish = (page: File | null, err?: unknown) => {
      if (done) return;
      done = true;
      unwatch?.();
      scan?.close();
      if (result) URL.revokeObjectURL(result.url);
      layer.remove();
      window.removeEventListener("hashchange", leave);
      if (closeOpen === leave) closeOpen = null;
      if (err) reject(err);
      else resolve(page);
    };
    const leave = () => finish(null);
    closeOpen = leave;
    window.addEventListener("hashchange", leave);

    const showBusy = (text: string) => {
      unwatch?.();
      stage.replaceChildren(h("div", { class: "spinner-box" }, h("div", { class: "spinner" }), h("p", {}, text)));
      bar.replaceChildren();
    };

    const render = async () => {
      if (!scan) return;
      const mine = ++run;
      showBusy("Wird gescannt …");
      try {
        const r = await scan.render(quad, mode, trim);
        if (done || mine !== run) return;
        if (result) URL.revokeObjectURL(result.url);
        result = { file: r.file, url: URL.createObjectURL(r.file) };
        whitened = r.whitened;
        showPreview();
      } catch (err) {
        if (mine === run) finish(null, err);
      }
    };

    const showPreview = () => {
      if (!result) return;
      unwatch?.();
      const page = result;
      const white = h("input", { type: "checkbox", checked: whitened });
      white.addEventListener("change", () => {
        mode = white.checked ? "on" : "off";
        void render();
      });
      stage.replaceChildren(h("img", { class: "scan-page", src: page.url, alt: "Scan der Seite" }));
      bar.replaceChildren(
        h(
          "div",
          { class: "scan-tools" },
          h("label", { class: "scan-white" }, white, h("span", {}, "Papier weiß")),
          h("button", { type: "button", class: "secondary", onclick: showCorners }, icon("crop"), h("span", {}, "Ecken"))
        ),
        h("button", { type: "button", class: "primary", onclick: () => finish(page.file) }, "Übernehmen")
      );
    };

    const showCorners = () => {
      if (!scan) return;
      unwatch?.();
      const s = scan;
      const edit: Pt[] = quad.map((p) => ({ x: p.x, y: p.y }));
      const outline = svg("polygon", { class: "scan-outline" });
      const overlay = svg("svg", { viewBox: `0 0 ${s.photoW} ${s.photoH}`, preserveAspectRatio: "none" });
      overlay.append(outline);
      const dots: SVGCircleElement[] = [];
      const grips: SVGCircleElement[] = [];
      const photo = h("div", { class: "scan-photo" }, s.preview, overlay as unknown as Node);
      const loupe = h("canvas", { class: "scan-loupe", width: LOUPE, height: LOUPE, hidden: true });
      const problem = h("span", { class: "error scan-hint", hidden: true }, "Die Ecken liegen über Kreuz.");
      const hint = h("span", { class: "muted scan-hint" }, "Punkte auf die Ecken des Blatts ziehen");

      const draw = () => {
        outline.setAttribute("points", edit.map((p) => `${p.x},${p.y}`).join(" "));
        edit.forEach((p, i) => {
          for (const c of [dots[i], grips[i]]) {
            c.setAttribute("cx", String(p.x));
            c.setAttribute("cy", String(p.y));
          }
        });
      };
      // The photo is shown as large as the screen allows; sizes of points and lines follow it.
      const fit = () => {
        const availW = stage.clientWidth - 40;
        const availH = stage.clientHeight - 40;
        if (availW <= 0 || availH <= 0) return;
        const shown = Math.min(availW / s.photoW, availH / s.photoH);
        photo.style.width = `${Math.round(s.photoW * shown)}px`;
        photo.style.height = `${Math.round(s.photoH * shown)}px`;
        const unit = 1 / shown; // photo pixels per screen pixel
        outline.setAttribute("stroke-width", String(2 * unit));
        dots.forEach((d) => {
          d.setAttribute("r", String(9 * unit));
          d.setAttribute("stroke-width", String(3 * unit));
        });
        grips.forEach((g) => g.setAttribute("r", String(26 * unit)));
      };
      const magnify = (p: Pt, clientX: number) => {
        const ctx = loupe.getContext("2d");
        if (!ctx) return;
        const f = s.preview.width / s.photoW;
        const span = LOUPE / 2; // preview pixels shown, so twice as large as in the preview picture
        ctx.fillStyle = "#888";
        ctx.fillRect(0, 0, LOUPE, LOUPE);
        ctx.drawImage(s.preview, p.x * f - span / 2, p.y * f - span / 2, span, span, 0, 0, LOUPE, LOUPE);
        ctx.strokeStyle = "#2f6bdb";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(LOUPE / 2, LOUPE / 2 - 14);
        ctx.lineTo(LOUPE / 2, LOUPE / 2 + 14);
        ctx.moveTo(LOUPE / 2 - 14, LOUPE / 2);
        ctx.lineTo(LOUPE / 2 + 14, LOUPE / 2);
        ctx.stroke();
        // Always on the side the finger is not on.
        const box = stage.getBoundingClientRect();
        loupe.classList.toggle("right", clientX < box.left + box.width / 2);
        loupe.hidden = false;
      };

      edit.forEach((_, i) => {
        const dot = svg("circle", { class: "scan-handle" });
        const grip = svg("circle", { class: "scan-grip" }); // larger, invisible: easy to hit with a finger
        dots.push(dot);
        grips.push(grip);
        let grab: Pt | null = null;
        const toPhoto = (ev: PointerEvent): Pt => {
          const box = overlay.getBoundingClientRect();
          return { x: ((ev.clientX - box.left) / box.width) * s.photoW, y: ((ev.clientY - box.top) / box.height) * s.photoH };
        };
        grip.addEventListener("pointerdown", (ev) => {
          ev.preventDefault();
          grip.setPointerCapture(ev.pointerId);
          const at = toPhoto(ev);
          grab = { x: edit[i].x - at.x, y: edit[i].y - at.y };
          magnify(edit[i], ev.clientX);
        });
        grip.addEventListener("pointermove", (ev) => {
          if (!grab) return;
          const at = toPhoto(ev);
          edit[i] = {
            x: Math.min(s.photoW - 1, Math.max(0, at.x + grab.x)),
            y: Math.min(s.photoH - 1, Math.max(0, at.y + grab.y)),
          };
          problem.hidden = true;
          hint.hidden = false;
          draw();
          magnify(edit[i], ev.clientX);
        });
        const drop = () => {
          grab = null;
          loupe.hidden = true;
        };
        grip.addEventListener("pointerup", drop);
        grip.addEventListener("pointercancel", drop);
        overlay.append(dot, grip);
      });

      const accept = () => {
        if (!convex(edit)) {
          problem.hidden = false;
          hint.hidden = true;
          return;
        }
        quad = edit as Quad;
        trim = true;
        void render();
      };
      stage.replaceChildren(photo, loupe);
      bar.replaceChildren(hint, problem);
      if (result) bar.append(h("button", { type: "button", class: "secondary", onclick: showPreview }, "Zurück"));
      bar.append(h("button", { type: "button", class: "primary", onclick: accept }, "Fertig"));
      draw();
      fit();
      const watcher = new ResizeObserver(fit);
      watcher.observe(stage);
      unwatch = () => {
        watcher.disconnect();
        unwatch = null;
      };
    };

    document.body.append(layer);
    showBusy("Blatt wird gesucht …");
    openScan(file).then(
      (opened) => {
        if (done) {
          opened.close();
          return;
        }
        scan = opened;
        quad = opened.guess.quad;
        // No sheet found: the picture is taken whole (a flatbed scan, a screenshot); "Ecken" stays available.
        trim = opened.guess.found;
        void render();
      },
      (err) => finish(null, err)
    );
  });
}
