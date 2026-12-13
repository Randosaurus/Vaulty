// Quality probe for the document scan (NEXTSTEPS point 4, step 1): runs the scan code from
// src/scan-pure.ts on a photo, outside the app.
//   cd web
//   node tools/scan-probe.ts <photo.bmp> <output prefix> [long edge in pixels, default 2923 = A4 at 250 dpi, as in the app]
// Reads and writes plain 24-bit BMP files (Node has no JPEG reader); convert with any image tool.
// Writes <prefix>-ecken.bmp (photo with the found corners), <prefix>-gerade.bmp (cut out and straightened)
// and <prefix>-scan.bmp (light evened out), and prints the corners as JSON.
import { readFile, writeFile } from "node:fs/promises";
import { findPage, pageSize, straighten, whiten, type Img, type Quad } from "../src/scan-pure.ts";

function readBmp(buf: Buffer): Img {
  if (buf.toString("latin1", 0, 2) !== "BM") throw new Error("Keine BMP-Datei");
  const offset = buf.readUInt32LE(10);
  const w = buf.readInt32LE(18);
  const rawH = buf.readInt32LE(22);
  const bpp = buf.readUInt16LE(28);
  if (bpp !== 24 || buf.readUInt32LE(30) !== 0) throw new Error("Nur unkomprimierte 24-Bit-BMP");
  const h = Math.abs(rawH);
  const stride = (w * 3 + 3) & ~3;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const row = offset + (rawH > 0 ? h - 1 - y : y) * stride;
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      data[o] = buf[row + x * 3 + 2];
      data[o + 1] = buf[row + x * 3 + 1];
      data[o + 2] = buf[row + x * 3];
      data[o + 3] = 255;
    }
  }
  return { w, h, data };
}

function writeBmp(img: Img): Buffer {
  const stride = (img.w * 3 + 3) & ~3;
  const buf = Buffer.alloc(54 + stride * img.h);
  buf.write("BM", 0, "latin1");
  buf.writeUInt32LE(buf.length, 2);
  buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(img.w, 18);
  buf.writeInt32LE(img.h, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(24, 28);
  buf.writeUInt32LE(stride * img.h, 34);
  for (let y = 0; y < img.h; y++) {
    const row = 54 + (img.h - 1 - y) * stride;
    for (let x = 0; x < img.w; x++) {
      const o = (y * img.w + x) * 4;
      buf[row + x * 3] = img.data[o + 2];
      buf[row + x * 3 + 1] = img.data[o + 1];
      buf[row + x * 3 + 2] = img.data[o];
    }
  }
  return buf;
}

/** Small copy of the photo with the found sheet drawn in. */
function cornersPicture(img: Img, quad: Quad): Img {
  const f = Math.max(1, Math.round(Math.max(img.w, img.h) / 1200));
  const w = Math.floor(img.w / f);
  const h = Math.floor(img.h / f);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = (y * f * img.w + x * f) * 4;
      const o = (y * w + x) * 4;
      data[o] = img.data[s];
      data[o + 1] = img.data[s + 1];
      data[o + 2] = img.data[s + 2];
      data[o + 3] = 255;
    }
  }
  const dot = (cx: number, cy: number, rad: number, col: [number, number, number]): void => {
    for (let dy = -rad; dy <= rad; dy++) {
      for (let dx = -rad; dx <= rad; dx++) {
        const x = Math.round(cx) + dx;
        const y = Math.round(cy) + dy;
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const o = (y * w + x) * 4;
        data[o] = col[0];
        data[o + 1] = col[1];
        data[o + 2] = col[2];
      }
    }
  };
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / f);
    for (let s = 0; s <= steps; s++) dot((a.x + ((b.x - a.x) * s) / steps) / f, (a.y + ((b.y - a.y) * s) / steps) / f, 1, [0, 200, 60]);
  }
  for (const p of quad) dot(p.x / f, p.y / f, 6, [230, 0, 120]);
  return { w, h, data };
}

async function main(): Promise<void> {
  const [input, prefix, long] = process.argv.slice(2);
  if (!input || !prefix) throw new Error("Aufruf: node tools/scan-probe.ts <foto.bmp> <Ausgabe-Präfix> [lange Kante]");
  const maxLong = long ? Number(long) : 2923;
  const photo = readBmp(await readFile(input));
  const t0 = performance.now();
  const guess = findPage(photo);
  const t1 = performance.now();
  const size = pageSize(guess.quad, photo.w, photo.h, maxLong);
  const page = straighten(photo, guess.quad, size.w, size.h);
  const t2 = performance.now();
  await writeFile(prefix + "-ecken.bmp", writeBmp(cornersPicture(photo, guess.quad)));
  await writeFile(prefix + "-gerade.bmp", writeBmp(page));
  const t3 = performance.now();
  const whitened = whiten(page);
  const t4 = performance.now();
  await writeFile(prefix + "-scan.bmp", writeBmp(page));
  console.log(
    JSON.stringify({
      found: guess.found,
      score: Number(guess.score.toFixed(3)),
      quad: guess.quad.map((p) => [Math.round(p.x), Math.round(p.y)]),
      size,
      whitened: { done: whitened.done, printShare: Number(whitened.printShare.toFixed(3)), paperTint: Number(whitened.paperTint.toFixed(3)) },
      ms: { find: Math.round(t1 - t0), straighten: Math.round(t2 - t1), whiten: Math.round(t4 - t3) },
    }),
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
