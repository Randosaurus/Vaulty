// Document scan: find the sheet in a photo, straighten it, even out the light.
// Pure functions on RGBA pixel arrays: no DOM, so the same code runs in the browser and in Node
// (tools/scan-probe.ts). Only classic image processing: geometry and light change, never the content.

export interface Img {
  w: number;
  h: number;
  data: Uint8ClampedArray; // RGBA
}
export interface Pt {
  x: number;
  y: number;
}
/** Corners in the order top-left, top-right, bottom-right, bottom-left. */
export type Quad = [Pt, Pt, Pt, Pt];

export interface PageGuess {
  quad: Quad;
  /** False: no sheet found, the quad is the whole picture. */
  found: boolean;
  score: number;
}

interface Planes {
  w: number;
  h: number;
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
}

const DETECT_SIDE = 400; // long edge of the picture the sheet is searched in
const REFINE_SIDE = 1600; // long edge of the picture the edges are fine-tuned in
const MIN_SCORE = 0.3; // below this the "sheet" is more likely a box in the print than the paper edge
const LINE_STRIPES = 12; // the picture is cut into this many stripes when edge lines are picked
const A4 = Math.SQRT2;

// ---------- small helpers ----------

/** Box-averaged copy with the long edge at most maxSide. */
function shrink(img: Img, maxSide: number): Planes {
  const f = Math.max(1, Math.max(img.w, img.h) / maxSide);
  const w = Math.max(1, Math.round(img.w / f));
  const h = Math.max(1, Math.round(img.h / f));
  const r = new Float32Array(w * h);
  const g = new Float32Array(w * h);
  const b = new Float32Array(w * h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * img.h) / h);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * img.h) / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * img.w) / w);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * img.w) / w));
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let yy = y0; yy < y1; yy++) {
        let i = (yy * img.w + x0) * 4;
        for (let xx = x0; xx < x1; xx++, i += 4) {
          sr += d[i];
          sg += d[i + 1];
          sb += d[i + 2];
        }
      }
      const n = (y1 - y0) * (x1 - x0);
      const o = y * w + x;
      r[o] = sr / n;
      g[o] = sg / n;
      b[o] = sb / n;
    }
  }
  return { w, h, r, g, b };
}

/** Largest (max = true) or smallest value in a square window of the given radius. */
function extreme(src: Float32Array, w: number, h: number, rad: number, max: boolean): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = Math.max(0, x - rad);
      const e = Math.min(w - 1, x + rad);
      let v = src[y * w + a];
      for (let xx = a + 1; xx <= e; xx++) {
        const s = src[y * w + xx];
        if (max ? s > v : s < v) v = s;
      }
      tmp[y * w + x] = v;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      const a = Math.max(0, y - rad);
      const e = Math.min(h - 1, y + rad);
      let v = tmp[a * w + x];
      for (let yy = a + 1; yy <= e; yy++) {
        const s = tmp[yy * w + x];
        if (max ? s > v : s < v) v = s;
      }
      out[y * w + x] = v;
    }
  }
  return out;
}

/** Removes dark structures narrower than the window (text, lines) and keeps everything larger in place. */
function closing(src: Float32Array, w: number, h: number, rad: number): Float32Array {
  return extreme(extreme(src, w, h, rad, true), w, h, rad, false);
}

/** Median in a square window: drops single outliers and thin lines, keeps steps where they are. */
function median(src: Float32Array, w: number, h: number, rad: number): Float32Array {
  const out = new Float32Array(w * h);
  const win = new Float32Array((2 * rad + 1) * (2 * rad + 1));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let n = 0;
      for (let yy = Math.max(0, y - rad); yy <= Math.min(h - 1, y + rad); yy++) {
        for (let xx = Math.max(0, x - rad); xx <= Math.min(w - 1, x + rad); xx++) win[n++] = src[yy * w + xx];
      }
      const part = win.subarray(0, n).sort();
      out[y * w + x] = part[n >> 1];
    }
  }
  return out;
}

function blur(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const rad = Math.max(1, Math.ceil(sigma * 2.5));
  const kernel = new Float32Array(2 * rad + 1);
  let sum = 0;
  for (let i = -rad; i <= rad; i++) {
    kernel[i + rad] = Math.exp((-i * i) / (2 * sigma * sigma));
    sum += kernel[i + rad];
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let k = -rad; k <= rad; k++) v += kernel[k + rad] * src[y * w + Math.min(w - 1, Math.max(0, x + k))];
      tmp[y * w + x] = v;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let k = -rad; k <= rad; k++) v += kernel[k + rad] * tmp[Math.min(h - 1, Math.max(0, y + k)) * w + x];
      out[y * w + x] = v;
    }
  }
  return out;
}

function quantile(values: Float32Array, q: number): number {
  if (!values.length) return 0;
  const s = Float32Array.from(values).sort();
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))];
}

function dist(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function quadArea(q: Pt[]): number {
  let a = 0;
  for (let i = 0; i < q.length; i++) {
    const p = q[i];
    const n = q[(i + 1) % q.length];
    a += p.x * n.y - n.x * p.y;
  }
  return a / 2;
}

function fullQuad(w: number, h: number): Quad {
  return [
    { x: 0, y: 0 },
    { x: w - 1, y: 0 },
    { x: w - 1, y: h - 1 },
    { x: 0, y: h - 1 },
  ];
}

// ---------- 1. find the sheet ----------

/** A straight line x*c + y*s = rho, origin in the middle of the small picture. */
interface Line {
  c: number;
  s: number;
  rho: number;
  /** The picture border itself, used when the sheet runs out of the photo. */
  border: boolean;
}

interface EdgeMap {
  w: number;
  h: number;
  gx: Float32Array;
  gy: Float32Array;
  mag: Float32Array;
  thr: number;
}

function edges(sm: Planes): EdgeMap {
  const { w, h } = sm;
  const n = w * h;
  const gx = new Float32Array(n);
  const gy = new Float32Array(n);
  const mag = new Float32Array(n);
  for (const plane of [sm.r, sm.g, sm.b]) {
    // Closing wipes out the writing, so only the outline of the sheet and of large things remains.
    const p = blur(closing(plane, w, h, 3), w, h, 1);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const dx = (p[i - w + 1] + 2 * p[i + 1] + p[i + w + 1] - p[i - w - 1] - 2 * p[i - 1] - p[i + w - 1]) / 4;
        const dy = (p[i + w - 1] + 2 * p[i + w] + p[i + w + 1] - p[i - w - 1] - 2 * p[i - w] - p[i - w + 1]) / 4;
        const m = Math.hypot(dx, dy);
        if (m > mag[i]) {
          mag[i] = m;
          gx[i] = dx;
          gy[i] = dy;
        }
      }
    }
  }
  return { w, h, gx, gy, mag, thr: Math.max(5, 0.08 * quantile(mag, 0.98)) };
}

function intersect(a: Line, b: Line): Pt | null {
  const det = a.c * b.s - a.s * b.c;
  if (Math.abs(det) < 1e-6) return null;
  return { x: (a.rho * b.s - a.s * b.rho) / det, y: (a.c * b.rho - a.rho * b.c) / det };
}

/** Long straight edges, split into roughly horizontal and roughly vertical ones. */
function findLines(e: EdgeMap): { hor: Line[]; ver: Line[] } {
  const { w, h } = e;
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const diag = Math.ceil(Math.hypot(w, h) / 2) + 2;
  const nr = 2 * diag + 1;
  const cos = new Float32Array(180);
  const sin = new Float32Array(180);
  for (let t = 0; t < 180; t++) {
    cos[t] = Math.cos(((t - 45) * Math.PI) / 180);
    sin[t] = Math.sin(((t - 45) * Math.PI) / 180);
  }
  // Hough transform: every edge point votes for the lines that fit its own direction.
  const acc = new Float32Array(180 * nr);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const m = e.mag[i];
      if (m < e.thr) continue;
      const weight = Math.min(1, m / (3 * e.thr));
      const base = Math.round((Math.atan2(e.gy[i], e.gx[i]) * 180) / Math.PI + 45);
      for (let d = -3; d <= 3; d++) {
        const t = (((base + d) % 180) + 180) % 180;
        const rho = (x - cx) * cos[t] + (y - cy) * sin[t];
        acc[t * nr + Math.round(rho) + diag] += weight;
      }
    }
  }
  const minVotes = 0.3 * Math.min(w, h);
  const pick = (t0: number, t1: number, horizontal: boolean): Line[] => {
    const cand: { v: number; line: Line; a: number; b: number }[] = [];
    for (let t = t0; t <= t1; t++) {
      for (let r = 1; r < nr - 1; r++) {
        let v = 0;
        for (let dt = -1; dt <= 1; dt++) for (let dr = -1; dr <= 1; dr++) v += acc[(t + dt) * nr + r + dr];
        if (v < minVotes) continue;
        const line: Line = { c: cos[t], s: sin[t], rho: r - diag, border: false };
        // Where the line crosses the two opposite picture borders: tells apart lines that are really different.
        const a = horizontal ? (line.rho + cx * line.c) / line.s : (line.rho + cy * line.s) / line.c;
        const b = horizontal ? (line.rho - cx * line.c) / line.s : (line.rho - cy * line.s) / line.c;
        cand.push({ v, line, a, b });
      }
    }
    cand.sort((p, q) => q.v - p.v);
    // The best two lines of each of 12 stripes across the picture, not simply the strongest overall:
    // a busy print (bars, boxes) must not crowd out a faint outer edge of the sheet.
    const half = horizontal ? cy : cx;
    const perStripe = new Uint8Array(LINE_STRIPES);
    const kept: typeof cand = [];
    for (const c of cand) {
      if (kept.length >= 2 * LINE_STRIPES) break;
      const pos = ((c.a + c.b) / 2 + half) / (2 * half);
      const stripe = Math.min(LINE_STRIPES - 1, Math.max(0, Math.floor(pos * LINE_STRIPES)));
      if (perStripe[stripe] >= 2) continue;
      if (kept.some((k) => Math.abs(k.a - c.a) < 8 && Math.abs(k.b - c.b) < 8)) continue;
      perStripe[stripe]++;
      kept.push(c);
    }
    return kept.map((k) => k.line);
  };
  const ver = pick(10, 80, false); // normal points sideways
  const hor = pick(100, 170, true); // normal points up or down
  ver.push({ c: 1, s: 0, rho: -cx + 1, border: true }, { c: 1, s: 0, rho: cx - 1, border: true });
  hor.push({ c: 0, s: 1, rho: -cy + 1, border: true }, { c: 0, s: 1, rho: cy - 1, border: true });
  return { hor, ver };
}

interface Support {
  /** Share of the stretch that lies on a real edge (0..1). */
  share: number;
  /** +1: brighter on the side the line's normal points to (right or down), -1: the other way round. */
  polarity: number;
}

/**
 * How much of the stretch from a to b lies on a real edge, and which side of it is brighter.
 * `band`: how many pixels to either side of the line still count as "on the edge".
 */
function support(e: EdgeMap, line: Line, a: Pt, b: Pt, band = 1, insideOnly = false): Support {
  if (line.border) return { share: 0.2, polarity: 0 };
  const cx = (e.w - 1) / 2;
  const cy = (e.h - 1) / 2;
  const len = dist(a, b);
  const steps = Math.max(2, Math.round(len));
  let hit = 0;
  let pol = 0;
  let inside = 0;
  for (let k = 0; k <= steps; k++) {
    const px = a.x + ((b.x - a.x) * k) / steps;
    const py = a.y + ((b.y - a.y) * k) / steps;
    if (Math.abs(px) < cx - 1 && Math.abs(py) < cy - 1) inside++;
    let best = 0;
    let bestDot = 0;
    for (let off = -band; off <= band; off++) {
      const x = Math.round(px + off * line.c + cx);
      const y = Math.round(py + off * line.s + cy);
      if (x < 1 || y < 1 || x >= e.w - 1 || y >= e.h - 1) continue;
      const i = y * e.w + x;
      const m = e.mag[i];
      if (m < e.thr) continue;
      const dot = (e.gx[i] * line.c + e.gy[i] * line.s) / m;
      if (Math.abs(dot) < 0.9) continue; // the edge runs in another direction
      if (m > best) {
        best = m;
        bestDot = dot;
      }
    }
    if (best > 0) {
      hit++;
      pol += bestDot > 0 ? 1 : -1;
    }
  }
  // `insideOnly`: judge only the part that lies in the picture (what is outside cannot be seen).
  const share = insideOnly ? (inside >= 3 ? Math.min(1, hit / inside) : 0) : hit / (steps + 1);
  return { share, polarity: hit ? pol / hit : 0 };
}

/**
 * Suggests the four corners of the sheet. The caller shows them to the user, who confirms or corrects:
 * the app never crops on its own.
 */
export function findPage(img: Img): PageGuess {
  const sm = shrink(img, DETECT_SIDE);
  const e = edges(sm);
  const { w, h } = e;
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const { hor, ver } = findLines(e);
  hor.sort((p, q) => p.rho / p.s - q.rho / q.s);
  ver.sort((p, q) => p.rho / p.c - q.rho / q.c);
  // Corners and edge support are looked up many times over: work each out once.
  const nv = ver.length;
  const corners: (Pt | null)[] = [];
  for (const hl of hor) for (const vl of ver) corners.push(intersect(hl, vl));
  const cache = new Map<number, Support>();
  // Stretch of line `i` between the crossing lines `from` and `to` (hor between ver lines, or the reverse).
  const side = (horizontal: boolean, i: number, from: number, to: number): Support => {
    const key = (horizontal ? 1 << 18 : 0) | (i << 12) | (from << 6) | to;
    let s = cache.get(key);
    if (!s) {
      const a = horizontal ? corners[i * nv + from] : corners[from * nv + i];
      const b = horizontal ? corners[i * nv + to] : corners[to * nv + i];
      s = a && b ? support(e, horizontal ? hor[i] : ver[i], a, b) : { share: 0, polarity: 0 };
      cache.set(key, s);
    }
    return s;
  };
  // A real corner is where two edges end. An edge that runs on past a corner means the "corner" lies
  // on a fold or on a line across the sheet, and the sheet goes on behind it.
  const reach = Math.round(Math.max(w, h) * 0.08);
  const beyondCache = new Map<number, number>();
  const beyond = (horizontal: boolean, i: number, at: number, forward: boolean): number => {
    const key = (horizontal ? 1 << 19 : 0) | (forward ? 1 << 18 : 0) | (i << 6) | at;
    let v = beyondCache.get(key);
    if (v === undefined) {
      const line = horizontal ? hor[i] : ver[i];
      const corner = horizontal ? corners[i * nv + at] : corners[at * nv + i];
      v = 0;
      if (corner && !line.border) {
        // Along the line, away from the sheet: to the right or down when `forward`.
        const sign = forward ? 1 : -1;
        const dx = (horizontal ? line.s : -line.s) * sign;
        const dy = (horizontal ? -line.c : line.c) * sign;
        const from = { x: corner.x + dx * 4, y: corner.y + dy * 4 };
        const to = { x: corner.x + dx * (4 + reach), y: corner.y + dy * (4 + reach) };
        // Only what lies in the picture counts: an edge that runs on right up to the picture border
        // (a table edge, a keyboard behind a sheet that fills the picture) still runs on.
        v = support(e, line, from, to, 3, true).share;
      }
      beyondCache.set(key, v);
    }
    return v;
  };
  let best: { q: Quad; score: number } | null = null;
  for (let t = 0; t < hor.length; t++) {
    for (let b = t + 1; b < hor.length; b++) {
      for (let l = 0; l < ver.length; l++) {
        for (let r = l + 1; r < ver.length; r++) {
          const tl = corners[t * nv + l];
          const tr = corners[t * nv + r];
          const br = corners[b * nv + r];
          const bl = corners[b * nv + l];
          if (!tl || !tr || !br || !bl) continue;
          const q: Quad = [tl, tr, br, bl];
          if (q.some((p) => Math.abs(p.x) > cx * 1.08 || Math.abs(p.y) > cy * 1.08)) continue;
          const area = quadArea(q);
          if (area < 0.15 * w * h) continue;
          const top = dist(tl, tr);
          const bottom = dist(bl, br);
          const left = dist(tl, bl);
          const right = dist(tr, br);
          if (Math.min(top, bottom) / Math.max(top, bottom) < 0.5) continue;
          if (Math.min(left, right) / Math.max(left, right) < 0.5) continue;
          const sTop = side(true, t, l, r);
          const sRight = side(false, r, t, b);
          const sBottom = side(true, b, l, r);
          const sLeft = side(false, l, t, b);
          const mean = (sTop.share + sRight.share + sBottom.share + sLeft.share) / 4;
          const weakest = Math.min(sTop.share, sRight.share, sBottom.share, sLeft.share);
          // A sheet is brighter (or darker) than its surroundings on all four sides alike. The normals of
          // the top and left line point into the sheet, those of the bottom and right line out of it.
          const sameSide = Math.abs(sTop.polarity - sRight.polarity - sBottom.polarity + sLeft.polarity) / 4;
          // The second strongest of the eight: a fold or a table edge runs on at two corners, while one
          // chance line in the background (a pattern in a blanket) must not spoil a good sheet.
          const runsOn = [
            beyond(true, t, l, false), beyond(true, t, r, true), beyond(true, b, l, false), beyond(true, b, r, true),
            beyond(false, l, t, false), beyond(false, l, b, true), beyond(false, r, t, false), beyond(false, r, b, true),
          ].sort((x, y) => y - x)[1];
          const score =
            mean * (0.4 + 0.6 * weakest) * (0.75 + 0.25 * sameSide) * (1 - 0.75 * runsOn) * Math.pow(area / (w * h), 0.3);
          if (!best || score > best.score) best = { q, score };
        }
      }
    }
  }
  if (!best || best.score < MIN_SCORE) return { quad: fullQuad(img.w, img.h), found: false, score: best ? best.score : 0 };
  const f = img.w / w;
  const coarse = best.q.map((p) => ({ x: (p.x + cx + 0.5) * f - 0.5, y: (p.y + cy + 0.5) * f - 0.5 })) as Quad;
  return { quad: refine(img, coarse), found: true, score: best.score };
}

/** Moves each side of the quad onto the exact paper edge, looked up in a sharper copy of the photo. */
function refine(img: Img, quad: Quad): Quad {
  const mid = shrink(img, REFINE_SIDE);
  const { w, h } = mid;
  const f = w / img.w;
  const planes = [mid.r, mid.g, mid.b].map((p) => blur(p, w, h, 1.2));
  const q = quad.map((p) => ({ x: (p.x + 0.5) * f - 0.5, y: (p.y + 0.5) * f - 0.5 }));
  const centre = { x: (q[0].x + q[1].x + q[2].x + q[3].x) / 4, y: (q[0].y + q[1].y + q[2].y + q[3].y) / 4 };
  // Look for the exact edge within 1 % of the picture's size around the rough line. In proportion to
  // the picture at hand: in a small live picture a fixed reach got as far as the first line of text.
  const reach = Math.max(3, Math.round(Math.max(w, h) * 0.01));
  const at = (p: Float32Array, x: number, y: number): number => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi < 0 || yi < 0 || xi >= w || yi >= h) return NaN;
    return p[yi * w + xi];
  };
  const sides: { a: Pt; b: Pt }[] = [];
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const len = dist(a, b);
    let nx = -(b.y - a.y) / len;
    let ny = (b.x - a.x) / len;
    if ((centre.x - a.x) * nx + (centre.y - a.y) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    const count = Math.max(2, Math.floor((len * 0.88) / 3));
    const ts: number[] = [];
    const ds: number[] = [];
    const strength = new Float32Array(2 * reach + 1);
    for (let j = 0; j < count; j++) {
      const t = 0.06 + (0.88 * j) / (count - 1);
      const px = a.x + (b.x - a.x) * t;
      const py = a.y + (b.y - a.y) * t;
      let top = 0;
      for (let d = -reach; d <= reach; d++) {
        let s = 0;
        for (const p of planes) {
          const diff = at(p, px + nx * (d + 2), py + ny * (d + 2)) - at(p, px + nx * (d - 2), py + ny * (d - 2));
          if (Math.abs(diff) > s) s = Math.abs(diff); // NaN (outside the photo) never wins
        }
        strength[d + reach] = s;
        if (s > top) top = s;
      }
      if (top < 4) continue;
      // A sheet often throws a narrow shadow: of several strong edges the innermost one is the paper.
      for (let d = reach - 1; d > -reach; d--) {
        const s = strength[d + reach];
        if (s >= 0.6 * top && s >= strength[d + reach - 1] && s >= strength[d + reach + 1]) {
          ts.push(t);
          ds.push(d);
          break;
        }
      }
    }
    // Straight line through the found points; points far off (a dent, a fold) are left out step by step.
    let keep = ts.map((_, k) => k);
    let off0 = 0;
    let slope = 0;
    for (let round = 0; round < 4 && keep.length >= 8; round++) {
      let st = 0;
      let sd = 0;
      let stt = 0;
      let std = 0;
      for (const k of keep) {
        st += ts[k];
        sd += ds[k];
        stt += ts[k] * ts[k];
        std += ts[k] * ds[k];
      }
      const n = keep.length;
      const den = n * stt - st * st;
      if (Math.abs(den) < 1e-9) break;
      slope = (n * std - st * sd) / den;
      off0 = (sd - slope * st) / n;
      const res = keep.map((k) => Math.abs(ds[k] - (off0 + slope * ts[k])));
      const limit = Math.max(1.5, 2.5 * quantile(Float32Array.from(res), 0.5));
      const next = keep.filter((_, idx) => res[idx] <= limit);
      if (next.length === keep.length) break;
      keep = next;
    }
    if (keep.length < 8) {
      off0 = 0;
      slope = 0;
    }
    sides.push({
      a: { x: a.x + nx * off0, y: a.y + ny * off0 },
      b: { x: b.x + nx * (off0 + slope), y: b.y + ny * (off0 + slope) },
    });
  }
  const cross = (s1: { a: Pt; b: Pt }, s2: { a: Pt; b: Pt }, fallback: Pt): Pt => {
    const d1x = s1.b.x - s1.a.x;
    const d1y = s1.b.y - s1.a.y;
    const d2x = s2.b.x - s2.a.x;
    const d2y = s2.b.y - s2.a.y;
    const den = d1x * d2y - d1y * d2x;
    if (Math.abs(den) < 1e-9) return fallback;
    const u = ((s2.a.x - s1.a.x) * d2y - (s2.a.y - s1.a.y) * d2x) / den;
    return { x: s1.a.x + d1x * u, y: s1.a.y + d1y * u };
  };
  const out = q.map((p, i) => cross(sides[(i + 3) % 4], sides[i], p));
  return out.map((p) => ({ x: (p.x + 0.5) / f - 0.5, y: (p.y + 0.5) / f - 0.5 })) as Quad;
}

// ---------- 2. straighten ----------

export interface PageSize {
  w: number;
  h: number;
  /** The sheet has the proportions of A4 and was set to exactly A4. */
  a4: boolean;
}

/** Real height / width of the sheet, worked out from the perspective in the photo. */
export function pageRatio(q: Quad, imgW: number, imgH: number): number {
  const u0 = imgW / 2;
  const v0 = imgH / 2;
  const m = (p: Pt): [number, number, number] => [p.x - u0, p.y - v0, 1];
  const crossP = (a: number[], b: number[]): number[] => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const dot = (a: number[], b: number[]): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const m1 = m(q[0]);
  const m2 = m(q[1]);
  const m3 = m(q[3]);
  const m4 = m(q[2]);
  const simple = (dist(q[0], q[3]) + dist(q[1], q[2])) / (dist(q[0], q[1]) + dist(q[3], q[2]));
  const d2 = dot(crossP(m2, m4), m3);
  const d3 = dot(crossP(m3, m4), m2);
  if (Math.abs(d2) < 1e-9 || Math.abs(d3) < 1e-9) return simple;
  const k2 = dot(crossP(m1, m4), m3) / d2;
  const k3 = dot(crossP(m1, m4), m2) / d3;
  const n2 = [k2 * m2[0] - m1[0], k2 * m2[1] - m1[1], k2 - 1];
  const n3 = [k3 * m3[0] - m1[0], k3 * m3[1] - m1[1], k3 - 1];
  // Focal length of the camera from the perspective; with a nearly flat view it cannot be measured,
  // then a usual phone camera is assumed (it hardly matters in that case).
  const diag = Math.hypot(imgW, imgH);
  let f2 = (0.65 * diag) ** 2;
  if (Math.abs(n2[2] * n3[2]) > 1e-12) {
    const est = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]);
    if (est > (0.3 * diag) ** 2 && est < (4 * diag) ** 2) f2 = est;
  }
  const w2 = n2[0] * n2[0] + n2[1] * n2[1] + n2[2] * n2[2] * f2;
  const h2 = n3[0] * n3[0] + n3[1] * n3[1] + n3[2] * n3[2] * f2;
  if (!(w2 > 0) || !(h2 > 0)) return simple;
  const ratio = Math.sqrt(h2 / w2);
  return ratio > 0.2 && ratio < 5 ? ratio : simple;
}

/** Size of the straightened page in pixels. Nearly A4 becomes exactly A4, anything else keeps its shape. */
export function pageSize(q: Quad, imgW: number, imgH: number, maxLong: number): PageSize {
  let ratio = pageRatio(q, imgW, imgH);
  let a4 = false;
  if (Math.abs(ratio - A4) / A4 < 0.04) {
    ratio = A4;
    a4 = true;
  } else if (Math.abs(ratio - 1 / A4) * A4 < 0.04) {
    ratio = 1 / A4;
    a4 = true;
  }
  // As many pixels as the photo really has for the sheet, never blown up.
  const wPx = Math.max(dist(q[0], q[1]), dist(q[3], q[2]));
  const hPx = Math.max(dist(q[0], q[3]), dist(q[1], q[2]));
  let h = Math.max(hPx, wPx * ratio);
  let w = h / ratio;
  const scale = Math.min(1, maxLong / Math.max(w, h));
  w = Math.max(1, Math.round(w * scale));
  h = Math.max(1, Math.round(h * scale));
  return { w, h, a4 };
}

/** Solves the 8 equations of a perspective map from the rectangle (0,0)-(w,h) to the quad. */
function homography(q: Quad, w: number, h: number): Float64Array {
  const src: [number, number][] = [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h],
  ];
  const a: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const [u, v] = src[i];
    const { x, y } = q[i];
    a.push([u, v, 1, 0, 0, 0, -u * x, -v * x, x]);
    a.push([0, 0, 0, u, v, 1, -u * y, -v * y, y]);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    [a[c], a[p]] = [a[p], a[c]];
    const d = a[c][c] || 1e-12;
    for (let k = c; k < 9; k++) a[c][k] /= d;
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const m = a[r][c];
      if (!m) continue;
      for (let k = c; k < 9; k++) a[r][k] -= m * a[c][k];
    }
  }
  return Float64Array.from([...a.map((row) => row[8]), 1]);
}

/**
 * Cuts the sheet out and pulls it straight. `inset` (share of the page width) trims a hair off every side,
 * so no strip of table shows where the paper edge is not perfectly straight.
 */
export function straighten(img: Img, quad: Quad, outW: number, outH: number, inset = 0.004): Img {
  const m = inset * outW;
  // Map the rectangle (-m,-m)-(outW+m,outH+m) onto the quad, then read only the inner part.
  const hm = homography(quad, outW + 2 * m, outH + 2 * m);
  const out = new Uint8ClampedArray(outW * outH * 4);
  const d = img.data;
  const sw = img.w;
  const sh = img.h;
  // Photo much larger than the page: average several readings per pixel instead of skipping pixels.
  const srcW = (dist(quad[0], quad[1]) + dist(quad[3], quad[2])) / 2;
  const n = Math.min(4, Math.max(1, Math.round(srcW / outW)));
  const cubic = n === 1;
  const wgt = new Float64Array(8);
  for (let v = 0; v < outH; v++) {
    for (let u = 0; u < outW; u++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = 0; sy < n; sy++) {
        for (let sx = 0; sx < n; sx++) {
          const pu = u + (sx + 0.5) / n + m;
          const pv = v + (sy + 0.5) / n + m;
          const den = hm[6] * pu + hm[7] * pv + 1;
          const x = (hm[0] * pu + hm[1] * pv + hm[2]) / den - 0.5;
          const y = (hm[3] * pu + hm[4] * pv + hm[5]) / den - 0.5;
          const x0 = Math.floor(x);
          const y0 = Math.floor(y);
          const fx = x - x0;
          const fy = y - y0;
          if (cubic) {
            // Catmull-Rom: keeps writing sharper than plain linear blending.
            for (let k = 0; k < 2; k++) {
              const t = k ? fy : fx;
              const o = k * 4;
              wgt[o] = ((-t + 2) * t - 1) * t * 0.5;
              wgt[o + 1] = ((3 * t - 5) * t * t + 2) * 0.5;
              wgt[o + 2] = ((-3 * t + 4) * t + 1) * t * 0.5;
              wgt[o + 3] = (t - 1) * t * t * 0.5;
            }
            for (let j = 0; j < 4; j++) {
              const yy = Math.min(sh - 1, Math.max(0, y0 - 1 + j));
              const wy = wgt[4 + j];
              for (let i = 0; i < 4; i++) {
                const xx = Math.min(sw - 1, Math.max(0, x0 - 1 + i));
                const wv = wy * wgt[i];
                const p = (yy * sw + xx) * 4;
                r += wv * d[p];
                g += wv * d[p + 1];
                b += wv * d[p + 2];
              }
            }
          } else {
            const xa = Math.min(sw - 1, Math.max(0, x0));
            const xb = Math.min(sw - 1, Math.max(0, x0 + 1));
            const ya = Math.min(sh - 1, Math.max(0, y0));
            const yb = Math.min(sh - 1, Math.max(0, y0 + 1));
            const p00 = (ya * sw + xa) * 4;
            const p10 = (ya * sw + xb) * 4;
            const p01 = (yb * sw + xa) * 4;
            const p11 = (yb * sw + xb) * 4;
            const w00 = (1 - fx) * (1 - fy);
            const w10 = fx * (1 - fy);
            const w01 = (1 - fx) * fy;
            const w11 = fx * fy;
            r += w00 * d[p00] + w10 * d[p10] + w01 * d[p01] + w11 * d[p11];
            g += w00 * d[p00 + 1] + w10 * d[p10 + 1] + w01 * d[p01 + 1] + w11 * d[p11 + 1];
            b += w00 * d[p00 + 2] + w10 * d[p10 + 2] + w01 * d[p01 + 2] + w11 * d[p11 + 2];
          }
        }
      }
      const o = (v * outW + u) * 4;
      const nn = n * n;
      out[o] = r / nn;
      out[o + 1] = g / nn;
      out[o + 2] = b / nn;
      out[o + 3] = 255;
    }
  }
  return { w: outW, h: outH, data: out };
}

// ---------- 3. even out the light ----------

export interface WhitenOptions {
  /** Brightness (share of the paper level) from which a pixel becomes pure white. */
  white?: number;
  /** The user asked for it: also whiten a sheet that does not look like white paper. */
  force?: boolean;
}

export interface WhitenResult {
  /** False: the picture does not look like a sheet of white paper, nothing was changed. */
  done: boolean;
  /** Share of the sheet that is large dark or coloured print (kept as it is, never bleached). */
  printShare: number;
  /** How far the paper is from neutral white or grey (0 = neutral). */
  paperTint: number;
}

// Brightness as a share of the paper around a pixel. Next to real ink, everything from WHITE_FROM up
// becomes pure white (keeps the soft rim of letters). With no ink anywhere near, everything from
// WHITE_ALONE up does: that swallows the print of the back side shining through thin paper (measured
// at 0.83 to 0.93 of the paper level) and other faint haze. "Ink near" fades in between NO_INK and INK.
const WHITE_FROM = 0.93;
const WHITE_ALONE = 0.76;
const NO_INK = 0.8;
const INK = 0.55;
const TONE_STEPS = 16;
const MAX_PRINT_SHARE = 0.35;
const MAX_PAPER_TINT = 0.4; // white paper under a warm lamp already reaches about 0.2

/**
 * Makes the paper white and the writing dark, in place. Works on the straightened sheet only, so the
 * light is measured on paper and nowhere else. Only for writing on white paper: a sheet that is mostly
 * print (a flyer, a photo) or coloured paper is left exactly as it is, because there "white" would be
 * a guess that changes the content.
 */
export function whiten(img: Img, opt: WhitenOptions = {}): WhitenResult {
  const white = opt.white ?? WHITE_FROM;
  const { w, h, data } = img;
  const k = Math.max(2, Math.round(w / 310)); // cell size in pixels
  const mw = Math.ceil(w / k);
  const mh = Math.ceil(h / k);
  const n = mw * mh;
  // Paper level per cell: the mean colour of its middle (40th to 62nd percentile of brightness).
  // That is the paper between the letters. The very brightest pixels are left out on purpose: phone
  // cameras sharpen, which puts a rim brighter than the paper around every letter.
  const lr = new Float32Array(n);
  const lg = new Float32Array(n);
  const lb = new Float32Array(n);
  const hist = new Uint16Array(256);
  for (let cy = 0; cy < mh; cy++) {
    for (let cx = 0; cx < mw; cx++) {
      hist.fill(0);
      const x1 = Math.min(w, (cx + 1) * k);
      const y1 = Math.min(h, (cy + 1) * k);
      let count = 0;
      for (let y = cy * k; y < y1; y++) {
        for (let x = cx * k; x < x1; x++) {
          const i = (y * w + x) * 4;
          hist[(data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8]++;
          count++;
        }
      }
      let lo = 0;
      let hi = 255;
      let seen = 0;
      for (let v = 0; v < 256; v++) {
        const before = seen;
        seen += hist[v];
        if (before < count * 0.4 && seen >= count * 0.4) lo = v;
        if (seen >= count * 0.62) {
          hi = v;
          break;
        }
      }
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sn = 0;
      for (let y = cy * k; y < y1; y++) {
        for (let x = cx * k; x < x1; x++) {
          const i = (y * w + x) * 4;
          const l = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
          if (l < lo || l > hi) continue;
          sr += data[i];
          sg += data[i + 1];
          sb += data[i + 2];
          sn++;
        }
      }
      const o = cy * mw + cx;
      lr[o] = sr / sn;
      lg[o] = sg / sn;
      lb[o] = sb / sn;
    }
  }
  // Fill in everything dark that is narrower than about 1.5 cm (writing, logos, lines): what remains is
  // the brightness of the paper itself, shadows and folds included.
  // The median before it drops single cells that are too bright, which the closing would otherwise spread.
  const rad = Math.max(2, Math.round(mw * 0.036));
  const pr = closing(median(lr, mw, mh, 2), mw, mh, rad);
  const pg = closing(median(lg, mw, mh, 2), mw, mh, rad);
  const pb = closing(median(lb, mw, mh, 2), mw, mh, rad);
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) lum[i] = 0.3 * pr[i] + 0.59 * pg[i] + 0.11 * pb[i];
  const ref = quantile(lum, 0.75);
  if (ref < 60) return { done: false, printShare: 1, paperTint: 0 };
  const lit: number[] = [];
  for (let i = 0; i < n; i++) if (lum[i] >= 0.7 * ref) lit.push(i);
  const refR = quantile(Float32Array.from(lit, (i) => pr[i] / lum[i]), 0.5);
  const refB = quantile(Float32Array.from(lit, (i) => pb[i] / lum[i]), 0.5);
  const refG = (1 - 0.3 * refR - 0.11 * refB) / 0.59;
  const paperTint = 1 - Math.min(refR, refG, refB) / Math.max(refR, refG, refB);
  if (paperTint > MAX_PAPER_TINT && !opt.force) return { done: false, printShare: 0, paperTint };
  // Large dark or coloured areas are content (a photo, a coloured box), not light: there the paper level
  // is taken over from the paper around them, so they keep their look instead of being bleached.
  const bad = new Uint8Array(n);
  let badCount = 0;
  for (let i = 0; i < n; i++) {
    const l = lum[i];
    if (l < 0.5 * ref || Math.abs(pr[i] / l - refR) > 0.15 || Math.abs(pb[i] / l - refB) > 0.15) bad[i] = 1;
  }
  const grown = new Uint8Array(n);
  for (let y = 0; y < mh; y++) {
    for (let x = 0; x < mw; x++) {
      let any = 0;
      for (let dy = -1; dy <= 1 && !any; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < mw && yy < mh && bad[yy * mw + xx]) {
            any = 1;
            break;
          }
        }
      }
      grown[y * mw + x] = any;
      badCount += any;
    }
  }
  const printShare = badCount / n;
  if (printShare > MAX_PRINT_SHARE && !opt.force) return { done: false, printShare, paperTint };
  if (badCount) {
    const list: number[] = [];
    for (let i = 0; i < n; i++) {
      if (!grown[i]) continue;
      list.push(i);
      pr[i] = ref * refR;
      pg[i] = ref * refG;
      pb[i] = ref * refB;
    }
    for (let round = 0; round < 400; round++) {
      for (const i of list) {
        const x = i % mw;
        const y = (i - x) / mw;
        const l = x > 0 ? i - 1 : i;
        const r = x < mw - 1 ? i + 1 : i;
        const u = y > 0 ? i - mw : i;
        const d = y < mh - 1 ? i + mw : i;
        pr[i] = (pr[l] + pr[r] + pr[u] + pr[d]) / 4;
        pg[i] = (pg[l] + pg[r] + pg[u] + pg[d]) / 4;
        pb[i] = (pb[l] + pb[r] + pb[u] + pb[d]) / 4;
      }
    }
  }
  const maps = [blur(pr, mw, mh, 1.2), blur(pg, mw, mh, 1.2), blur(pb, mw, mh, 1.2)];
  // Where each pixel column sits between the cell centres of the paper-level maps (same for every row).
  const colA = new Int32Array(w);
  const colB = new Int32Array(w);
  const colF = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const gx = Math.min(mw - 1, Math.max(0, (x + 0.5) / k - 0.5));
    colA[x] = Math.floor(gx);
    colB[x] = Math.min(mw - 1, colA[x] + 1);
    colF[x] = gx - colA[x];
  }
  const levels = [new Float32Array(w), new Float32Array(w), new Float32Array(w)];
  /** Paper level of every pixel of row y, blended between the cell centres. */
  const levelRow = (y: number): void => {
    const gy = Math.min(mh - 1, Math.max(0, (y + 0.5) / k - 0.5));
    const y0 = Math.floor(gy);
    const y1 = Math.min(mh - 1, y0 + 1);
    const fy = gy - y0;
    for (let ch = 0; ch < 3; ch++) {
      const m = maps[ch];
      const out = levels[ch];
      for (let x = 0; x < w; x++) {
        const fx = colF[x];
        const top = m[y0 * mw + colA[x]] * (1 - fx) + m[y0 * mw + colB[x]] * fx;
        const bottom = m[y1 * mw + colA[x]] * (1 - fx) + m[y1 * mw + colB[x]] * fx;
        out[x] = top * (1 - fy) + bottom * fy;
      }
    }
  };
  // First pass: how much "ink" every pixel is, 0 = black, 200 = paper. Colour counts as ink too, so a
  // pale highlighter stroke is not mistaken for nothing. Along the way the histogram for the black point.
  const ink = new Uint8Array(w * h);
  const tone = new Uint32Array(256);
  for (let y = 0; y < h; y++) {
    levelRow(y);
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r = data[i] / levels[0][x];
      const g = data[i + 1] / levels[1][x];
      const b = data[i + 2] / levels[2][x];
      const lo = Math.min(r, g, b);
      const hi = Math.max(r, g, b);
      ink[y * w + x] = Math.min(255, Math.max(0, Math.round((2 * lo - hi) * 200)));
      tone[Math.min(255, Math.max(0, Math.round((0.3 * r + 0.59 * g + 0.11 * b) * 200)))]++;
    }
  }
  // Black point: how dark the darkest writing is after the light is evened out.
  let acc = 0;
  let black = 0;
  for (let i = 0; i < 256; i++) {
    acc += tone[i];
    if (acc >= w * h * 0.004) {
      black = i / 200;
      break;
    }
  }
  black = Math.min(0.3, Math.max(0.03, black));
  // The darkest ink within a few pixels of every pixel. Real writing has a dark core, and its soft rim
  // must stay or the letters get thinner. Print of the back side shining through thin paper (and other
  // faint haze) has no dark core anywhere near: there, everything light is taken to white.
  const near = darkestNearby(ink, w, h, Math.max(2, Math.round(w / 800)));
  const luts: Uint8ClampedArray[] = []; // value 0..2.55 of the paper level -> output, one per white point
  for (let n = 0; n < TONE_STEPS; n++) {
    const whiteAt = WHITE_ALONE + ((white - WHITE_ALONE) * n) / (TONE_STEPS - 1);
    const lut = new Uint8ClampedArray(1024);
    for (let i = 0; i < 1024; i++) lut[i] = Math.round(255 * Math.min(1, Math.max(0, (i / 400 - black) / (whiteAt - black))));
    luts.push(lut);
  }
  const lutFor = new Uint8Array(256); // darkest ink nearby -> which white point
  for (let i = 0; i < 256; i++) {
    const t = Math.min(1, Math.max(0, (NO_INK - i / 200) / (NO_INK - INK)));
    lutFor[i] = Math.round(t * t * (3 - 2 * t) * (TONE_STEPS - 1));
  }
  // Second pass: divide every pixel by the paper level at its place and set white and black.
  for (let y = 0; y < h; y++) {
    levelRow(y);
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const lut = luts[lutFor[near[y * w + x]]];
      data[i] = lut[Math.min(1023, Math.round((data[i] / levels[0][x]) * 400))];
      data[i + 1] = lut[Math.min(1023, Math.round((data[i + 1] / levels[1][x]) * 400))];
      data[i + 2] = lut[Math.min(1023, Math.round((data[i + 2] / levels[2][x]) * 400))];
    }
  }
  cleanBorder(img, grown, k, mw, mh);
  return { done: true, printShare, paperTint };
}

/** Smallest value within `rad` pixels of every pixel (square window). */
function darkestNearby(src: Uint8Array, w: number, h: number, rad: number): Uint8Array {
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const a = Math.max(0, x - rad);
      const e = Math.min(w - 1, x + rad);
      let v = 255;
      for (let xx = a; xx <= e; xx++) if (src[row + xx] < v) v = src[row + xx];
      tmp[row + x] = v;
    }
  }
  for (let y = 0; y < h; y++) {
    const a = Math.max(0, y - rad);
    const e = Math.min(h - 1, y + rad);
    for (let x = 0; x < w; x++) {
      let v = 255;
      for (let yy = a; yy <= e; yy++) if (tmp[yy * w + x] < v) v = tmp[yy * w + x];
      out[y * w + x] = v;
    }
  }
  return out;
}

/**
 * A paper edge is never perfectly straight, and a folded sheet does not lie flat, so a thin wedge of
 * table can remain at the rim. Starting at the rim, everything that is not white is made white as long
 * as it stays within 6 mm of the rim (on A4) and its colour runs on evenly: the wedge is one material,
 * so the cleaning stops where something of another colour begins (writing close to the edge).
 * Anything further inside, not connected to the rim, or part of a large printed area, is left alone.
 */
function cleanBorder(img: Img, print: Uint8Array, k: number, mw: number, mh: number): void {
  const { w, h, data } = img;
  const band = Math.max(2, Math.round(w * 0.03));
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  // `from`: pixel index of the neighbour the cleaning comes from (its colour before it was whitened
  // is passed along), or -1 at the rim itself.
  const push = (x: number, y: number, fromR: number, fromG: number, fromB: number): void => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    if (Math.min(x, y, w - 1 - x, h - 1 - y) >= band) return;
    const p = y * w + x;
    if (seen[p]) return;
    const r = data[p * 4];
    const g = data[p * 4 + 1];
    const b = data[p * 4 + 2];
    if (Math.min(r, g, b) >= 236) return; // white already
    if (fromR >= 0 && Math.abs(r - fromR) + Math.abs(g - fromG) + Math.abs(b - fromB) > 90) return;
    // Print that runs to the rim (a coloured bar, a dark page) is content, not table.
    if (print[Math.min(mh - 1, Math.floor(y / k)) * mw + Math.min(mw - 1, Math.floor(x / k))]) return;
    seen[p] = 1;
    stack.push(p);
  };
  for (let x = 0; x < w; x++) {
    push(x, 0, -1, 0, 0);
    push(x, h - 1, -1, 0, 0);
  }
  for (let y = 0; y < h; y++) {
    push(0, y, -1, 0, 0);
    push(w - 1, y, -1, 0, 0);
  }
  while (stack.length) {
    const p = stack.pop() as number;
    const r = data[p * 4];
    const g = data[p * 4 + 1];
    const b = data[p * 4 + 2];
    data[p * 4] = 255;
    data[p * 4 + 1] = 255;
    data[p * 4 + 2] = 255;
    const x = p % w;
    const y = (p - x) / w;
    push(x + 1, y, r, g, b);
    push(x - 1, y, r, g, b);
    push(x, y + 1, r, g, b);
    push(x, y - 1, r, g, b);
  }
}
