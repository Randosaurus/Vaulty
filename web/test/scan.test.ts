import { test } from "node:test";
import assert from "node:assert/strict";
import { findPage, pageRatio, pageSize, straighten, whiten, type Img, type Pt, type Quad } from "../src/scan-pure.ts";

// Small repeatable noise, so the pictures are not unrealistically clean.
function noise(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 4294967296 - 0.5) * 8;
  };
}

function inside(q: Pt[], x: number, y: number): boolean {
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    if ((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) < 0) return false;
  }
  return true;
}

/** A photo of a light sheet (with dark lines of "writing") lying on a darker table. */
function photoOfSheet(w: number, h: number, q: Quad, table: [number, number, number], paper: [number, number, number]): Img {
  const data = new Uint8ClampedArray(w * h * 4);
  const n = noise(7);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const on = inside(q, x, y);
      // "Writing": thin dark lines well inside the sheet.
      const line = on && y % 40 < 6 && inside(q.map((p) => ({ x: p.x + (w / 2 - p.x) * 0.25, y: p.y + (h / 2 - p.y) * 0.25 })), x, y);
      const c = line ? [40, 40, 45] : on ? paper : table;
      const o = (y * w + x) * 4;
      const d = n();
      data[o] = c[0] + d;
      data[o + 1] = c[1] + d;
      data[o + 2] = c[2] + d;
      data[o + 3] = 255;
    }
  }
  return { w, h, data };
}

const near = (a: Pt, b: Pt, tol: number): boolean => Math.hypot(a.x - b.x, a.y - b.y) <= tol;

test("findPage: finds a tilted sheet on a darker table", () => {
  const q: Quad = [{ x: 180, y: 140 }, { x: 1010, y: 190 }, { x: 1060, y: 1420 }, { x: 120, y: 1380 }];
  const guess = findPage(photoOfSheet(1200, 1600, q, [110, 85, 60], [215, 215, 212]));
  assert.equal(guess.found, true);
  guess.quad.forEach((p, i) => assert.ok(near(p, q[i], 8), `Ecke ${i}: ${JSON.stringify(p)} statt ${JSON.stringify(q[i])}`));
});

test("findPage: finds a white sheet on a light wooden table (little contrast)", () => {
  const q: Quad = [{ x: 150, y: 120 }, { x: 1050, y: 130 }, { x: 1070, y: 1450 }, { x: 140, y: 1460 }];
  const guess = findPage(photoOfSheet(1200, 1600, q, [205, 185, 160], [205, 208, 212]));
  assert.equal(guess.found, true);
  guess.quad.forEach((p, i) => assert.ok(near(p, q[i], 8), `Ecke ${i}: ${JSON.stringify(p)} statt ${JSON.stringify(q[i])}`));
});

test("findPage: a picture that is the page itself (flatbed scan) is taken whole", () => {
  const w = 900;
  const h = 1270;
  const full: Quad = [{ x: -5, y: -5 }, { x: w + 5, y: -5 }, { x: w + 5, y: h + 5 }, { x: -5, y: h + 5 }];
  const guess = findPage(photoOfSheet(w, h, full, [0, 0, 0], [250, 250, 250]));
  assert.equal(guess.found, false);
  assert.deepEqual(guess.quad, [{ x: 0, y: 0 }, { x: w - 1, y: 0 }, { x: w - 1, y: h - 1 }, { x: 0, y: h - 1 }]);
});

test("pageRatio and pageSize: A4 seen from straight above becomes exactly A4", () => {
  const q: Quad = [{ x: 500, y: 400 }, { x: 2500, y: 400 }, { x: 2500, y: 3228 }, { x: 500, y: 3228 }];
  assert.ok(Math.abs(pageRatio(q, 3024, 4032) - Math.SQRT2) < 0.01);
  const size = pageSize(q, 3024, 4032, 3508);
  assert.equal(size.a4, true);
  assert.ok(Math.abs(size.h / size.w - Math.SQRT2) < 0.002);
  assert.ok(size.h <= 3508 && size.h >= 2828, "nicht aufgeblasen und nicht unter die Foto-Auflösung");
});

test("pageSize: a long narrow sheet keeps its shape and is never enlarged", () => {
  const q: Quad = [{ x: 200, y: 50 }, { x: 780, y: 50 }, { x: 780, y: 1250 }, { x: 200, y: 1250 }];
  const size = pageSize(q, 960, 1280, 3508);
  assert.equal(size.a4, false);
  assert.ok(Math.abs(size.h / size.w - 1200 / 580) < 0.03);
  assert.ok(size.h <= 1201);
});

test("pageSize: A4 seen at an angle is still recognised as A4", () => {
  // A4 sheet lying flat, camera (focal length 3000 px) tilted about 20 degrees over its lower edge.
  const f = 3000;
  const tilt = (20 * Math.PI) / 180;
  const corner = (X: number, Y: number): Pt => {
    const y = Y * Math.cos(tilt);
    const z = 4200 + Y * Math.sin(tilt);
    return { x: 1512 + (f * X) / z, y: 2016 + (f * y) / z };
  };
  const q: Quad = [corner(-1050, -1485), corner(1050, -1485), corner(1050, 1485), corner(-1050, 1485)];
  assert.ok(Math.abs(pageRatio(q, 3024, 4032) - Math.SQRT2) < 0.03, String(pageRatio(q, 3024, 4032)));
  assert.equal(pageSize(q, 3024, 4032, 3508).a4, true);
});

test("straighten: cuts the sheet out, nothing of the table remains", () => {
  const q: Quad = [{ x: 180, y: 140 }, { x: 1010, y: 190 }, { x: 1060, y: 1420 }, { x: 120, y: 1380 }];
  const photo = photoOfSheet(1200, 1600, q, [110, 85, 60], [215, 215, 212]);
  const page = straighten(photo, q, 600, 848);
  assert.equal(page.w, 600);
  assert.equal(page.h, 848);
  for (const [x, y] of [[2, 2], [597, 2], [597, 845], [2, 845], [300, 20]]) {
    const o = (y * 600 + x) * 4;
    assert.ok(page.data[o] > 190, `Punkt ${x},${y} ist Papier (${page.data[o]})`);
  }
});

/** A straightened page: paper lit unevenly (bright left, dim right, warm tint), writing, a red box, a dark wedge at the rim. */
function unevenPage(w: number, h: number): Img {
  const data = new Uint8ClampedArray(w * h * 4);
  const n = noise(11);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const light = 1 - 0.45 * (x / w); // falls off to the right
      let c = [235 * light, 225 * light, 205 * light];
      if (y % 36 < 5 && x > 80 && x < w - 80 && y > 80 && y < h * 0.55) c = [45 * light, 45 * light, 48 * light];
      if (x > 100 && x < 380 && y > h * 0.65 && y < h * 0.65 + 180) c = [200 * light, 40 * light, 35 * light];
      if (x < 6 && y > 300 && y < 700) c = [60, 45, 30]; // table showing at a paper edge that is not straight
      const o = (y * w + x) * 4;
      const d = n();
      data[o] = c[0] + d;
      data[o + 1] = c[1] + d;
      data[o + 2] = c[2] + d;
      data[o + 3] = 255;
    }
  }
  return { w, h, data };
}

test("whiten: paper white everywhere, writing dark, colour kept, rim cleaned", () => {
  const w = 1240;
  const h = 1754;
  const page = unevenPage(w, h);
  const res = whiten(page);
  assert.equal(res.done, true);
  const px = (x: number, y: number): number[] => Array.from(page.data.subarray((y * w + x) * 4, (y * w + x) * 4 + 3));
  for (const [x, y] of [[40, 40], [w - 40, 40], [620, 1500], [w - 40, h - 40], [600, 100]]) {
    assert.ok(Math.min(...px(x, y)) >= 250, `Papier bei ${x},${y}: ${px(x, y)}`);
  }
  // Writing: left (bright) and right (dim) both end up dark.
  assert.ok(Math.max(...px(200, 110)) < 70, `Schrift links: ${px(200, 110)}`);
  assert.ok(Math.max(...px(w - 200, 110)) < 70, `Schrift rechts: ${px(w - 200, 110)}`);
  // The red box stays red and is not bleached.
  const red = px(240, Math.round(h * 0.65) + 90);
  assert.ok(red[0] > 150 && red[1] < 90 && red[2] < 90, `Rot: ${red}`);
  // The dark wedge at the rim is gone.
  assert.ok(Math.min(...px(2, 500)) >= 250, `Rand: ${px(2, 500)}`);
});

/** A page that is mostly dark print with a light band on top (a flyer). */
function flyer(w: number, h: number): Img {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = y < h * 0.3 ? [205, 200, 198] : [25, 22, 24];
      const o = (y * w + x) * 4;
      data[o] = c[0];
      data[o + 1] = c[1];
      data[o + 2] = c[2];
      data[o + 3] = 255;
    }
  }
  return { w, h, data };
}

test("whiten: a sheet that is mostly print is left exactly as it is", () => {
  const page = flyer(800, 1600);
  const before = page.data.slice();
  const res = whiten(page);
  assert.equal(res.done, false);
  assert.ok(res.printShare > 0.35);
  assert.deepEqual(page.data, before);
});

test("whiten: strongly coloured paper is left as it is, unless the user asks for it", () => {
  const w = 800;
  const h = 1130;
  const make = (): Img => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) data.set([235, 220, 110, 255], i * 4); // yellow paper
    return { w, h, data };
  };
  const page = make();
  const before = page.data.slice();
  assert.equal(whiten(page).done, false);
  assert.deepEqual(page.data, before);
  const forced = make();
  assert.equal(whiten(forced, { force: true }).done, true);
  assert.ok(Math.min(forced.data[0], forced.data[1], forced.data[2]) >= 250);
});

test("findPage: a fold across the sheet is not taken for its edge", () => {
  // A letter folded in three: the upper third tilts towards the light (clearly brighter) and looks a
  // little narrower. The fold is a strong straight line, but the paper goes on behind it.
  const w = 1200;
  const h = 1600;
  const outer: Quad = [{ x: 150, y: 110 }, { x: 1040, y: 110 }, { x: 1060, y: 1480 }, { x: 130, y: 1480 }];
  const upper: Quad = [{ x: 175, y: 110 }, { x: 1015, y: 110 }, { x: 1047, y: 560 }, { x: 143, y: 560 }];
  const lower: Quad = [{ x: 143, y: 560 }, { x: 1047, y: 560 }, { x: 1060, y: 1480 }, { x: 130, y: 1480 }];
  const data = new Uint8ClampedArray(w * h * 4);
  const n = noise(5);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = inside(upper, x, y) ? [222, 221, 216] : inside(lower, x, y) ? [166, 165, 161] : [205, 180, 150];
      const o = (y * w + x) * 4;
      const d = n();
      data[o] = c[0] + d;
      data[o + 1] = c[1] + d;
      data[o + 2] = c[2] + d;
      data[o + 3] = 255;
    }
  }
  const guess = findPage({ w, h, data });
  assert.equal(guess.found, true);
  guess.quad.forEach((p, i) => assert.ok(near(p, outer[i], 40), `Ecke ${i}: ${JSON.stringify(p)} statt ${JSON.stringify(outer[i])}`));
});

test("whiten: print of the back side shining through disappears, real grey print and writing stay", () => {
  const w = 1240;
  const h = 1754;
  const data = new Uint8ClampedArray(w * h * 4);
  const n = noise(3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 215; // paper
      if (y > 200 && y < 600 && y % 30 < 12 && x > 150 && x < 1000) v = 215 * 0.86; // back side, faint and soft
      if (y > 800 && y < 1100 && y % 36 < 5 && x > 150 && x < 1000) v = 40; // writing
      if (x > 700 && x < 900 && y > 1300 && y < 1360) v = 215 * 0.62; // a grey logo, 1 cm high
      const o = (y * w + x) * 4;
      const d = n();
      data[o] = v + d;
      data[o + 1] = v + d;
      data[o + 2] = v + d;
      data[o + 3] = 255;
    }
  }
  const page: Img = { w, h, data };
  assert.equal(whiten(page).done, true);
  const at = (x: number, y: number): number => page.data[(y * w + x) * 4];
  for (const [x, y] of [[300, 215], [600, 395], [900, 575]]) assert.ok(at(x, y) >= 250, `Rückseite bei ${x},${y}: ${at(x, y)}`);
  assert.ok(at(500, 830) < 70, `Schrift: ${at(500, 830)}`);
  const logo = at(800, 1330);
  assert.ok(logo > 110 && logo < 200, `graues Logo bleibt grau: ${logo}`);
});

test("whiten: a wedge of table at the rim is cleaned, writing next to it stays", () => {
  const w = 1240;
  const h = 1754;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let c = [215, 215, 212];
      if (y < 600 && x < 30 - y / 20) c = [200, 150, 100]; // wood showing beside a tilted part of the sheet
      if (x >= 22 && x < 34 && y > 200 && y < 500 && y % 20 < 12) c = [30, 30, 32]; // small print close to the edge
      const o = (y * w + x) * 4;
      data[o] = c[0];
      data[o + 1] = c[1];
      data[o + 2] = c[2];
      data[o + 3] = 255;
    }
  }
  const page: Img = { w, h, data };
  assert.equal(whiten(page).done, true);
  const px = (x: number, y: number): number[] => Array.from(page.data.subarray((y * w + x) * 4, (y * w + x) * 4 + 3));
  assert.ok(Math.min(...px(3, 50)) >= 250, `Tisch am Rand: ${px(3, 50)}`);
  assert.ok(Math.min(...px(12, 300)) >= 250, `Tisch neben der Schrift: ${px(12, 300)}`);
  assert.ok(Math.max(...px(28, 305)) < 80, `Schrift am Rand bleibt: ${px(28, 305)}`);
});

test("findPage: something long behind the sheet (a keyboard) is not taken for its top edge", () => {
  // The sheet fills the picture from side to side, as in a phone's video picture. Above it lies a dark
  // keyboard whose lower edge runs across the whole picture: a strong line, but not the sheet's edge.
  const w = 1080;
  const h = 1920;
  const sheet: Quad = [{ x: 28, y: 420 }, { x: 1050, y: 430 }, { x: 1066, y: 1800 }, { x: 12, y: 1790 }];
  const data = new Uint8ClampedArray(w * h * 4);
  const n = noise(9);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // The upper part of the sheet catches more light and is close to the colour of the table.
      const c = inside(sheet, x, y) ? (y < 900 ? [228, 216, 190] : [190, 193, 198]) : y < 250 ? [70, 72, 75] : [225, 200, 165];
      const o = (y * w + x) * 4;
      const d = n();
      data[o] = c[0] + d;
      data[o + 1] = c[1] + d;
      data[o + 2] = c[2] + d;
      data[o + 3] = 255;
    }
  }
  const guess = findPage({ w, h, data });
  assert.equal(guess.found, true);
  guess.quad.forEach((p, i) => assert.ok(near(p, sheet[i], 10), `Ecke ${i}: ${JSON.stringify(p)} statt ${JSON.stringify(sheet[i])}`));
});
