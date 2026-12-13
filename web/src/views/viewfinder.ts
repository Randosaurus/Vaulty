// The live viewfinder: the camera runs inside Vaulty, a frame lies around the sheet, and once the phone is
// held still the picture is taken by itself (a shutter button stays for the hand). Hands back one photo
// of the sheet; cutting out, straightening and whitening happen afterwards in the scan screen
// (views/scan.ts), which looks for the sheet again in the full photo.
//
// What the camera gives was tried out on the owner's iPhone (10.12.2026, NEXTSTEPS point 4):
// - asked for a large 4:3 picture, the phone sends 3024 x 4032 (the usual 16:9 video wastes width on
//   an upright sheet and ends near 250 dpi);
// - a real photo (ImageCapture.takePhoto) works when asked for without settings; with settings it
//   failed there, so none are passed. If it fails, the video picture is taken instead.
import { h, errorMessage } from "../ui";
import { icon } from "../icons";
import * as session from "../session";
import type { ScanAnswer, ScanRequest } from "../scan-worker";
import type { Pt } from "../scan-pure";

const SVG = "http://www.w3.org/2000/svg";
const LIVE_EDGE = 480; // long edge of the small picture the sheet is searched in while the camera runs
const STEADY = 3; // at least this many matching findings in a row ...
const STEADY_MS = 900; // ... over at least this long: the phone is held still
const PHOTO_TIMEOUT = 6000;

interface PhotoTaker {
  takePhoto(): Promise<Blob>;
}

/** The camera cannot be used inside the page (no permission, no camera, old browser). */
export const NO_CAMERA = "no-camera";

// One viewfinder at a time; it closes when Vaulty locks, the page is left or the app goes to the background.
let closeOpen: (() => void) | null = null;
session.onLock(() => closeOpen?.());

/** Largest distance between matching corners of two findings. */
function apart(a: Pt[], b: Pt[]): number {
  return Math.max(...a.map((p, i) => Math.hypot(p.x - b[i].x, p.y - b[i].y)));
}

export interface ViewfinderOptions {
  /**
   * Shows a button "Datei": for a page that is already a file (photo library, PDF). Called straight from
   * the tap, so it may open a file dialog; the viewfinder then closes with null.
   */
  onPickFile?: () => void;
}

/**
 * Opens the viewfinder. Resolves with the photo of one sheet, with null when the user leaves it, or with
 * NO_CAMERA when the camera cannot be used here (the caller then falls back to the phone's own camera app).
 */
export function takePagePhoto(options: ViewfinderOptions = {}): Promise<File | null | typeof NO_CAMERA> {
  return new Promise((resolve) => {
    closeOpen?.();
    let stream: MediaStream | null = null;
    let track: MediaStreamTrack | null = null;
    let done = false;
    let busy = false; // the picture is being taken
    let timer = 0;
    let nextId = 1;
    // The frame that is drawn (smoothed), the last raw finding, and how long both have agreed.
    let shown: Pt[] | null = null;
    let lastRaw: Pt[] | null = null;
    let steady = 0;
    let steadySince = 0;
    let misses = 0;
    const isSteady = (): boolean => steady >= STEADY && performance.now() - steadySince >= STEADY_MS;
    const pending = new Map<number, (a: ScanAnswer) => void>();
    const worker = new Worker(new URL("../scan-worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<ScanAnswer>) => {
      const answer = pending.get(event.data.id);
      pending.delete(event.data.id);
      answer?.(event.data);
    };

    const video = h("video", { playsinline: true, autoplay: true });
    video.muted = true;
    const outline = document.createElementNS(SVG, "polygon");
    outline.setAttribute("class", "scan-outline");
    outline.setAttribute("stroke-width", "3");
    const overlay = document.createElementNS(SVG, "svg");
    overlay.setAttribute("preserveAspectRatio", "none");
    overlay.append(outline);
    const view = h("div", { class: "finder-view" }, video, overlay as unknown as Node);
    const stage = h("div", { class: "scan-stage" }, view);
    const hint = h("span", { class: "finder-hint" }, "Kamera startet …");
    const light = h("button", { type: "button", class: "secondary", hidden: true }, "Licht an");
    const shutter = h("button", { type: "button", class: "primary", disabled: true }, icon("camera"), h("span", {}, "Auslösen"));
    const pick = h("button", { type: "button", class: "secondary", hidden: !options.onPickFile }, icon("file"), h("span", {}, "Datei"));
    pick.addEventListener("click", () => {
      options.onPickFile?.();
      finish(null);
    });
    const layer = h(
      "div",
      { class: "scan-layer", role: "dialog", "aria-label": "Seite scannen" },
      h(
        "header",
        { class: "topbar" },
        h("button", { type: "button", class: "back scan-cancel", "aria-label": "Abbrechen", onclick: () => finish(null) }, icon("back"), h("span", {}, "Abbrechen")),
        h("h1", { class: "page-title" }, "Seite scannen")
      ),
      stage,
      h("div", { class: "scan-bar" }, hint, light, pick, shutter)
    );

    const finish = (result: File | null | typeof NO_CAMERA) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      watcher.disconnect();
      stream?.getTracks().forEach((t) => t.stop()); // also switches the light off
      worker.terminate();
      layer.remove();
      window.removeEventListener("hashchange", leave);
      document.removeEventListener("visibilitychange", hidden);
      if (closeOpen === leave) closeOpen = null;
      resolve(result);
    };
    const leave = () => finish(null);
    // In the background the phone stops the camera anyway; better to come back to a clean start.
    const hidden = () => {
      if (document.visibilityState === "hidden") finish(null);
    };
    closeOpen = leave;
    window.addEventListener("hashchange", leave);
    document.addEventListener("visibilitychange", hidden);

    // The camera picture is shown as large as the screen allows, the frame lies exactly on top of it.
    const fit = () => {
      if (!video.videoWidth) return;
      const availW = stage.clientWidth - 24;
      const availH = stage.clientHeight - 24;
      if (availW <= 0 || availH <= 0) return;
      const scale = Math.min(availW / video.videoWidth, availH / video.videoHeight);
      view.style.width = `${Math.round(video.videoWidth * scale)}px`;
      view.style.height = `${Math.round(video.videoHeight * scale)}px`;
    };
    const watcher = new ResizeObserver(fit);
    watcher.observe(stage);
    video.onresize = fit;

    const drawFrame = () => {
      outline.setAttribute("points", shown ? shown.map((p) => `${p.x},${p.y}`).join(" ") : "");
      outline.classList.toggle("ready", isSteady());
      if (busy) return;
      hint.textContent = !shown ? "Blatt suchen …" : isSteady() ? "Ruhig, passt" : "Ruhig halten …";
    };

    /**
     * One finding from the live picture. A single finding that differs is ignored: the frame only moves
     * when it is confirmed, so it does not jump around. Matching findings are blended, which calms it.
     */
    const take = (raw: Pt[] | null, sw: number, sh: number) => {
      const tolerance = 0.035 * Math.hypot(sw, sh);
      if (!raw) {
        lastRaw = null;
        if (++misses >= 3) {
          shown = null;
          steady = 0;
        }
      } else {
        misses = 0;
        if (shown && apart(raw, shown) < tolerance) {
          shown = shown.map((p, i) => ({ x: (p.x + raw[i].x) / 2, y: (p.y + raw[i].y) / 2 }));
          steady++;
        } else if (lastRaw && apart(raw, lastRaw) < tolerance) {
          shown = raw.map((p) => ({ x: p.x, y: p.y })); // twice in a row somewhere else: the sheet has moved
          steady = 1;
          steadySince = performance.now();
        }
        lastRaw = raw;
      }
      drawFrame();
      if (isSteady() && !busy) void capture();
    };

    // Looks for the sheet in a small copy of the current camera picture, again and again.
    const small = document.createElement("canvas");
    const look = () => {
      if (done) return;
      const again = (ms: number) => (timer = window.setTimeout(look, ms));
      if (busy || !video.videoWidth) return void again(300);
      const f = Math.min(1, LIVE_EDGE / Math.max(video.videoWidth, video.videoHeight));
      small.width = Math.round(video.videoWidth * f);
      small.height = Math.round(video.videoHeight * f);
      const ctx = small.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, small.width, small.height);
      const pixels = ctx.getImageData(0, 0, small.width, small.height);
      const id = nextId++;
      const sw = small.width;
      const sh = small.height;
      pending.set(id, (answer) => {
        if (done) return;
        overlay.setAttribute("viewBox", `0 0 ${sw} ${sh}`);
        if (!busy) take("guess" in answer && answer.guess.found ? answer.guess.quad : null, sw, sh);
        again(80);
      });
      const request: ScanRequest = { id, type: "find", w: sw, h: sh, buffer: pixels.data.buffer as ArrayBuffer };
      worker.postMessage(request, [request.buffer]);
    };

    /** A real photo if the browser hands one out, else the video picture as it is. */
    const picture = async (): Promise<Blob> => {
      if (track && "ImageCapture" in window) {
        try {
          const Taker = (window as unknown as { ImageCapture: new (t: MediaStreamTrack) => PhotoTaker }).ImageCapture;
          return await Promise.race([
            new Taker(track).takePhoto(),
            new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error("timeout")), PHOTO_TIMEOUT)),
          ]);
        } catch {
          // fall through to the video picture
        }
      }
      const frame = document.createElement("canvas");
      frame.width = video.videoWidth;
      frame.height = video.videoHeight;
      frame.getContext("2d")?.drawImage(video, 0, 0);
      const blob = await new Promise<Blob | null>((ok) => frame.toBlob(ok, "image/jpeg", 0.95));
      frame.width = 0;
      frame.height = 0;
      if (!blob) throw new Error("Das Kamerabild ließ sich nicht festhalten.");
      return blob;
    };

    const capture = async () => {
      if (busy || done || !video.videoWidth) return;
      busy = true;
      shutter.disabled = true;
      hint.textContent = "Aufnahme …";
      try {
        const blob = await picture();
        finish(new File([blob], "kamera.jpg", { type: blob.type || "image/jpeg" }));
      } catch (err) {
        busy = false;
        shutter.disabled = false;
        hint.textContent = "Aufnahme ging nicht: " + errorMessage(err);
      }
    };
    shutter.addEventListener("click", () => void capture());

    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) return finish(NO_CAMERA);
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: "environment" }, width: { ideal: 4032 }, height: { ideal: 3024 } },
        });
      } catch {
        return finish(NO_CAMERA);
      }
      if (done) return stream.getTracks().forEach((t) => t.stop());
      video.srcObject = stream;
      await video.play().catch(() => undefined);
      const current = stream.getVideoTracks()[0];
      track = current;
      fit();
      // No picture after a while (blocked or broken): use the phone's camera app instead.
      window.setTimeout(() => {
        if (!done && !video.videoWidth) finish(NO_CAMERA);
      }, 5000);
      // The camera light: off at first (it glares on glossy paper), a button where the phone allows it.
      const caps = (current.getCapabilities?.() ?? {}) as MediaTrackCapabilities & { torch?: boolean };
      if (caps.torch) {
        let on = false;
        light.hidden = false;
        light.addEventListener("click", async () => {
          try {
            await current.applyConstraints({ advanced: [{ torch: !on } as MediaTrackConstraintSet] });
            on = !on;
            light.textContent = on ? "Licht aus" : "Licht an";
          } catch {
            light.hidden = true;
          }
        });
      }
      shutter.disabled = false;
      look();
    };

    document.body.append(layer);
    void start();
  });
}
