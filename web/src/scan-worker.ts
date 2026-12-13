// Runs the document scan (scan-pure.ts) in its own thread, so the page stays responsive while a photo
// of 12 million pixels is searched, straightened and evened out. Driven by scan.ts.
import { findPage, pageSize, straighten, whiten, type Img, type PageGuess, type Quad } from "./scan-pure";

export type ScanRequest =
  | { id: number; type: "load"; w: number; h: number; buffer: ArrayBuffer }
  // Only look for the sheet in a (small) picture, without keeping it: for the live camera view.
  | { id: number; type: "find"; w: number; h: number; buffer: ArrayBuffer }
  | { id: number; type: "render"; quad: Quad; maxLong: number; inset: number; whiten: "auto" | "on" | "off" };

export type ScanAnswer =
  | { id: number; error: true }
  | { id: number; guess: PageGuess }
  | { id: number; w: number; h: number; buffer: ArrayBuffer; whitened: boolean };

let photo: Img | null = null;

self.onmessage = (event: MessageEvent<ScanRequest>) => {
  const m = event.data;
  try {
    if (m.type === "find") {
      const answer: ScanAnswer = { id: m.id, guess: findPage({ w: m.w, h: m.h, data: new Uint8ClampedArray(m.buffer) }) };
      self.postMessage(answer);
      return;
    }
    if (m.type === "load") {
      photo = { w: m.w, h: m.h, data: new Uint8ClampedArray(m.buffer) };
      const answer: ScanAnswer = { id: m.id, guess: findPage(photo) };
      self.postMessage(answer);
      return;
    }
    if (!photo) throw new Error("no photo");
    const size = pageSize(m.quad, photo.w, photo.h, m.maxLong);
    const page = straighten(photo, m.quad, size.w, size.h, m.inset);
    const whitened = m.whiten === "off" ? false : whiten(page, { force: m.whiten === "on" }).done;
    const buffer = page.data.buffer as ArrayBuffer;
    const answer: ScanAnswer = { id: m.id, w: page.w, h: page.h, buffer, whitened };
    self.postMessage(answer, { transfer: [buffer] });
  } catch {
    const answer: ScanAnswer = { id: m.id, error: true };
    self.postMessage(answer);
  }
};
