// Red frames around the blacked-out passages of a mail text on the letter page (Schwärzen, Schritt 5). Kept apart
// from mail-view.ts, so the letter page does not load the mail reader for it.

import { secretRanges } from "./text-redact.ts";

/**
 * Where Vaulty drew each line of a mail's text (sizes in pixels of the drawn page, `page` counted from 0). The mail
 * view is drawn by Vaulty itself, so it knows where a blacked-out passage sits (Schwärzen, Schritt 5).
 */
export interface MailLayout {
  width: number;
  height: number;
  lines: { page: number; text: string; x: number; y: number; h: number; font: string }[];
}

/**
 * The red frames around the blacked-out passages on page `n` (from 1) of the drawn mail text, as fractions of the
 * page. Found as when the AI reads (text-redact.ts), also across a line break; a passage on two lines gets two frames.
 */
export function passageFrames(layout: MailLayout, n: number, secrets: readonly string[]): { x: number; y: number; w: number; h: number }[] {
  if (!secrets.length || !layout.lines.length) return [];
  const starts: number[] = [];
  let flat = "";
  for (const line of layout.lines) {
    starts.push(flat.length);
    flat += line.text + "\n";
  }
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return [];
  const out: { x: number; y: number; w: number; h: number }[] = [];
  for (const r of secretRanges(flat, secrets)) {
    layout.lines.forEach((line, i) => {
      if (line.page !== n - 1) return;
      const from = Math.max(r.start, starts[i]) - starts[i];
      const to = Math.min(r.end, starts[i] + line.text.length) - starts[i];
      if (to <= from) return;
      ctx.font = line.font;
      const x = line.x + ctx.measureText(line.text.slice(0, from)).width;
      const w = ctx.measureText(line.text.slice(from, to)).width;
      out.push({ x: (x - 3) / layout.width, y: (line.y - 3) / layout.height, w: (w + 6) / layout.width, h: (line.h - 2) / layout.height });
    });
  }
  return out;
}
