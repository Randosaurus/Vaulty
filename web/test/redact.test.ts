// Tests for the black boxes of a letter marked "streng vertraulich" (web/src/redact-pure.ts, Schwärzen, NEXTSTEPS 1):
// how they are stored and where they land on a picture when they are burned in (web/src/redact.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { redactionPage, cleanRedactions, boxesOn, boxPixels, BOX_PADDING, REDACTED_PROMPT, joinRedactions, sameRedactions, isUnopenablePdf } from "../src/redact-pure.ts";
import { emptyMeta } from "../src/letter.ts";

test("Schwärzen: a new letter is not confidential and has no boxes", () => {
  assert.equal(emptyMeta().confidential, false);
  assert.deepEqual(emptyMeta().redactions, []);
});

test("Schwärzen: a page is named by stored file, part and page", () => {
  assert.equal(redactionPage(0, 0, 1), "0:0:1");
  assert.equal(redactionPage(3, 2, 14), "3:2:14");
});

test("Schwärzen: stored boxes are cleaned, kept inside the page, empty ones dropped", () => {
  const good = { page: "0:0:1", x: 0.1, y: 0.2, w: 0.3, h: 0.05 };
  assert.deepEqual(cleanRedactions([good]), [good]);
  assert.deepEqual(cleanRedactions(null), []);
  assert.deepEqual(cleanRedactions("x"), []);
  // wrong page names, missing or broken numbers
  assert.deepEqual(cleanRedactions([
    { ...good, page: "0:1" }, { ...good, page: "a:0:1" }, { ...good, page: 5 }, { ...good, x: "0.1" },
    { ...good, w: Number.NaN }, { ...good, h: Infinity }, null, 7,
  ]), []);
  // a box reaching over the edge is cut at the edge; one outside the page is moved onto its edge and dropped when empty
  assert.deepEqual(cleanRedactions([{ page: "1:0:2", x: 0.9, y: -0.5, w: 0.5, h: 0.8 }]), [{ page: "1:0:2", x: 0.9, y: 0, w: 0.09999999999999998, h: 0.8 }]);
  assert.deepEqual(cleanRedactions([{ ...good, w: 0 }, { ...good, h: -1 }, { ...good, x: 1.5 }]), []);
});

test("Schwärzen: the boxes of one page", () => {
  const list = cleanRedactions([
    { page: "0:0:1", x: 0, y: 0, w: 0.1, h: 0.1 },
    { page: "0:0:2", x: 0, y: 0, w: 0.1, h: 0.1 },
    { page: "0:0:1", x: 0.5, y: 0.5, w: 0.1, h: 0.1 },
  ]);
  assert.equal(boxesOn(list, "0:0:1").length, 2);
  assert.equal(boxesOn(list, "0:0:2").length, 1);
  assert.equal(boxesOn(list, "0:1:1").length, 0);
});

test("Schwärzen: a box on a picture is never smaller than drawn, and stays on the picture", () => {
  const box = { page: "0:0:1", x: 0.1234, y: 0.5, w: 0.2001, h: 0.0333 };
  const r = boxPixels(box, 1654, 2339);
  // covers at least the box itself, rounded outward and widened on every side
  assert.ok(r.x <= Math.floor(0.1234 * 1654) - BOX_PADDING);
  assert.ok(r.y <= Math.floor(0.5 * 2339) - BOX_PADDING);
  assert.ok(r.x + r.w >= Math.ceil((0.1234 + 0.2001) * 1654) + BOX_PADDING);
  assert.ok(r.y + r.h >= Math.ceil((0.5 + 0.0333) * 2339) + BOX_PADDING);
  // at the edges it is cut, never outside the picture
  assert.deepEqual(boxPixels({ page: "0:0:1", x: 0, y: 0, w: 1, h: 1 }, 800, 600), { x: 0, y: 0, w: 800, h: 600 });
  assert.deepEqual(boxPixels({ page: "0:0:1", x: 0.99, y: 0.99, w: 0.01, h: 0.01 }, 100, 100, 3), { x: 96, y: 96, w: 4, h: 4 });
});

test("Schwärzen: the AI is told not to guess under the boxes", () => {
  assert.match(REDACTED_PROMPT, /black boxes/);
  assert.match(REDACTED_PROMPT, /Never guess/);
  assert.match(REDACTED_PROMPT, /\[geschwärzt\]/);
});

test("Schwärzen: a box drawn in any direction, a corner pulled, a box moved, all stay on the page", async () => {
  const { boxBetween, pullCorner, moveBox } = await import("../src/redact-pure.ts");
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
  // drawn from bottom right to top left: the same box
  const b = boxBetween("0:0:1", { x: 0.6, y: 0.5 }, { x: 0.2, y: 0.3 });
  assert.ok(near(b.x, 0.2) && near(b.y, 0.3) && near(b.w, 0.4) && near(b.h, 0.2));
  // drawn past the edge: cut at the edge
  const edge = boxBetween("0:0:1", { x: 0.9, y: 0.9 }, { x: 1.4, y: -0.2 });
  assert.ok(near(edge.x, 0.9) && near(edge.y, 0) && near(edge.w, 0.1) && near(edge.h, 0.9));
  // the north-west corner pulled: the south-east corner stays
  const pulled = pullCorner(b, "nw", { x: 0.1, y: 0.1 });
  assert.ok(near(pulled.x, 0.1) && near(pulled.y, 0.1) && near(pulled.x + pulled.w, 0.6) && near(pulled.y + pulled.h, 0.5));
  // pulled across the opposite corner: still a proper box
  const across = pullCorner(b, "se", { x: 0.1, y: 0.2 });
  assert.ok(near(across.x, 0.1) && near(across.y, 0.2) && near(across.w, 0.1) && near(across.h, 0.1));
  // moved: keeps its size, stops at the edges
  const moved = moveBox(b, 0.9, -0.9);
  assert.ok(near(moved.x, 0.6) && near(moved.y, 0) && near(moved.w, 0.4) && near(moved.h, 0.2));
  assert.equal(moved.page, "0:0:1");
});

test("Prüfrunde 8: Fertig nimmt Kästen eines anderen Geräts dazu, statt sie zu löschen", () => {
  const pin = { page: "1:0:1", x: 0.1, y: 0.1, w: 0.2, h: 0.05 };
  const iban = { page: "1:0:1", x: 0.1, y: 0.5, w: 0.6, h: 0.05 };
  const mine = { page: "1:0:2", x: 0.3, y: 0.3, w: 0.1, h: 0.1 };
  assert.ok(sameRedactions([pin, iban], [{ ...pin }, { ...iban }]));
  assert.ok(!sameRedactions([pin], [pin, iban]));
  assert.ok(!sameRedactions([pin, iban], [iban, pin]));
  assert.deepEqual(joinRedactions([mine, pin], [pin, iban]), [mine, pin, iban], "each box once, nothing from the other device lost");
  assert.deepEqual(joinRedactions([], [pin]), [pin]);
});

test("Prüfrunde 8: ein PDF mit Passwort oder ein kaputtes PDF wird erkannt, andere Fehler nicht", async () => {
  const { PDFDocument, StandardFonts } = await import("@cantoo/pdf-lib");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]).drawText("Gehaltsabrechnung", { x: 60, y: 500, size: 30, font: await doc.embedFont(StandardFonts.Helvetica) });
  const plain = await doc.save();
  doc.encrypt({ userPassword: "Lohn2026", ownerPassword: "Owner2026" });
  const locked = await doc.save();
  const failure = (bytes: Uint8Array) => getDocument({ data: bytes.slice() }).promise.then(() => null, (err: unknown) => err);
  assert.equal(await failure(plain), null, "a normal PDF opens");
  assert.ok(isUnopenablePdf(await failure(locked)), "password");
  assert.ok(isUnopenablePdf(await failure(new TextEncoder().encode("%PDF-1.4\nkaputt"))), "no real PDF");
  // Prüfrunde 9: a lock pdf.js does not know (certificate instead of password, unknown version), same length
  const swap = (from: RegExp, to: string) => Uint8Array.from(Buffer.from(Buffer.from(locked).toString("latin1").replace(from, to), "latin1"));
  assert.ok(isUnopenablePdf(await failure(swap(/\/Filter \/Standard/, "/Filter /Standarx"))), "unknown encryption method");
  assert.ok(isUnopenablePdf(await failure(swap(/\/V \d/, "/V 9"))), "unsupported encryption algorithm");
  // Prüfrunde 10: a lock with a key length no program writes (Fable, Sonnet), same length of the file
  assert.ok(isUnopenablePdf(await failure(swap(/\/Length 256/, "/Length 100"))), "invalid key length");
  // time, memory, drawing: maybe this device only, so nothing is left out for them
  assert.ok(!isUnopenablePdf(new Error("timeout")) && !isUnopenablePdf(null) && !isUnopenablePdf({ name: "UnknownErrorException" }));
  assert.ok(!isUnopenablePdf({ name: "UnknownErrorException", message: "out of memory" }));
});
