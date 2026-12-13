// Office attachments are unpacked with checked sizes (web/src/attachment-text.ts, Prüfrunde 2 A14).
import { test } from "node:test";
import assert from "node:assert/strict";
import { unzipSync, zipSync } from "fflate";
import { officeBytes } from "../src/attachment-text.ts";

const text = (s: string) => new TextEncoder().encode(s);

/** Overwrites the claimed size of every member (local header and table of contents). */
function claimSize(zip: Uint8Array, size: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(zip);
  const view = new DataView(out.buffer);
  for (let i = 0; i + 4 <= out.length; i++) {
    const sig = view.getUint32(i, true);
    if (sig === 0x04034b50) view.setUint32(i + 22, size, true);
    if (sig === 0x02014b50) view.setUint32(i + 24, size, true);
  }
  return out;
}

test("Normale Office-Datei wird unverändert weitergegeben", async () => {
  const zip = zipSync({ "word/document.xml": text("<w:document>Hallo</w:document>"), "[Content_Types].xml": text("<Types/>"), "leer.txt": new Uint8Array(0), "ordner/": new Uint8Array(0) });
  const files = unzipSync(new Uint8Array(await officeBytes(new Uint8Array(zip))));
  assert.equal(new TextDecoder().decode(files["word/document.xml"]), "<w:document>Hallo</w:document>");
  assert.equal(files["leer.txt"].length, 0);
});

test("Ehrlich zu große Datei wird abgelehnt", async () => {
  const zip = zipSync({ "a.xml": new Uint8Array(25 * 1024 * 1024) });
  await assert.rejects(officeBytes(new Uint8Array(zip)), /zu groß/);
});

test("Gelogene Größe: Abbruch sofort, nicht nach dem ganzen Entpacken", async () => {
  const zip = claimSize(zipSync({ "a.xml": new Uint8Array(200 * 1024 * 1024) }), 1024);
  const started = performance.now();
  await assert.rejects(officeBytes(zip), /zu groß/);
  assert.ok(performance.now() - started < 300, "took " + (performance.now() - started));
});

test("Kaputte Datei: verständlicher Fehler", async () => {
  await assert.rejects(officeBytes(text("kein zip") as Uint8Array<ArrayBuffer>), /nicht lesen/);
  const zip = new Uint8Array(zipSync({ "a.xml": text("x".repeat(1000)) }));
  await assert.rejects(officeBytes(claimSize(zip, 2000)), /nicht lesen/);
});
