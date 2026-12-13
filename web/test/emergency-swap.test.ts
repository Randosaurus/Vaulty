// Swapping the Notfall-Kopie (Prüfrunde 3, A1): a slow server, a wiped key meanwhile, lost answers.
// Run: cd web; npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveStamp, lockWithCode, newCode, newKey, openWithCode, sameWrap, type Wrap } from "../src/vault.ts";
import { EmergencySwap } from "../src/emergency-swap.ts";

const USER = "user123";
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A fake server holding one vault record; every answer comes late. */
function fakeServer(start: Wrap) {
  const server = {
    emergency: start,
    saves: 0,
    loadFails: false,
    /** "lost": the copy is stored but the answer never arrives; "refused": nothing is stored. */
    saveFails: "" as "" | "lost" | "refused",
    /** The connection drops right after sending: the next load fails too. */
    dropAfterSave: false,
    load: async () => {
      await pause(20);
      if (server.loadFails) throw new Error("Keine Verbindung");
      return { emergency: JSON.parse(JSON.stringify(server.emergency)) as Wrap }; // like JSON from the server
    },
    save: async (_vault: { emergency: Wrap }, wrap: Wrap) => {
      await pause(20);
      server.saves++;
      if (server.saveFails === "refused") throw new Error("Keine Verbindung");
      server.emergency = JSON.parse(JSON.stringify(wrap));
      if (server.dropAfterSave) server.loadFails = true;
      if (server.saveFails === "lost") throw new Error("Keine Verbindung");
    },
  };
  return server;
}

async function setup() {
  const key = newKey();
  const stamp = await deriveStamp(key);
  const oldCode = newCode();
  const newOne = newCode();
  const server = fakeServer(await lockWithCode(key, oldCode, USER));
  const swap = new EmergencySwap(server.emergency, server.load, server.save);
  return { key, stamp, oldCode, newOne, server, swap };
}

async function opensTo(wrap: Wrap, code: string, stamp: string): Promise<boolean> {
  try {
    return (await deriveStamp(await openWithCode(wrap, code, USER))) === stamp;
  } catch {
    return false;
  }
}

test("Notfallcode tauschen: Abbrechen während des Tauschens zerstört nichts", async () => {
  const { key, stamp, newOne, server, swap } = await setup();
  const running = swap.run(key, newOne, USER, stamp);
  key.fill(0); // "Abbrechen" or closing wipes the caller's buffer while the swap waits for the server
  assert.deepEqual(await running, { state: "neu" });
  assert.ok(await opensTo(server.emergency, newOne, stamp), "neue Kopie öffnet mit dem neuen Code den richtigen Schlüssel");
});

test("Notfallcode tauschen: schon gelöschter Schlüssel wird nie verschlossen", async () => {
  const { key, stamp, oldCode, newOne, server, swap } = await setup();
  key.fill(0);
  const result = await swap.run(key, newOne, USER, stamp);
  assert.equal(result.state, "alt");
  assert.equal(server.saves, 0);
  assert.ok(await opensTo(server.emergency, oldCode, stamp), "alter Code gilt weiter");
});

test("Notfallcode tauschen: nach dem Schließen (kein Stempel) wird nichts gesendet", async () => {
  const { key, newOne, server, swap } = await setup();
  const result = await swap.run(key, newOne, USER, "");
  assert.equal(result.state, "alt");
  assert.equal(server.saves, 0);
});

test("Notfallcode tauschen: Antwort verloren, gespeichert ist aber die neue Kopie", async () => {
  const { key, stamp, newOne, server, swap } = await setup();
  server.saveFails = "lost";
  assert.deepEqual(await swap.run(key, newOne, USER, stamp), { state: "neu" });
  assert.ok(await opensTo(server.emergency, newOne, stamp));
});

test("Notfallcode tauschen: Speichern abgelehnt, alter Code gilt weiter, zweiter Versuch klappt", async () => {
  const { key, stamp, oldCode, newOne, server, swap } = await setup();
  server.saveFails = "refused";
  assert.equal((await swap.run(key, newOne, USER, stamp)).state, "alt");
  assert.ok(await opensTo(server.emergency, oldCode, stamp));
  server.saveFails = "";
  assert.deepEqual(await swap.run(key, newOne, USER, stamp), { state: "neu" });
  assert.ok(await opensTo(server.emergency, newOne, stamp));
});

test("Notfallcode tauschen: ganz ohne Verbindung unklar, danach sieht die App nach", async () => {
  const { key, stamp, newOne, server, swap } = await setup();
  server.saveFails = "lost";
  server.dropAfterSave = true;
  assert.equal((await swap.run(key, newOne, USER, stamp)).state, "unklar");
  assert.equal(swap.pending, true);
  server.loadFails = false;
  server.dropAfterSave = false;
  const saves = server.saves;
  assert.deepEqual(await swap.run(key, newOne, USER, stamp), { state: "neu" });
  assert.equal(server.saves, saves, "kein zweites Speichern, die neue Kopie lag schon dort");
  assert.ok(await opensTo(server.emergency, newOne, stamp));
});

test("Notfallcode tauschen: woanders inzwischen geändert wird nicht überschrieben", async () => {
  const { key, stamp, newOne, server, swap } = await setup();
  const elsewhere = await lockWithCode(key, newCode(), USER);
  server.emergency = elsewhere;
  assert.deepEqual(await swap.run(key, newOne, USER, stamp), { state: "woanders" });
  assert.equal(server.saves, 0);
  assert.ok(sameWrap(server.emergency, elsewhere));
});

test("Notfall-Kopie vergleichen: Reihenfolge der Felder egal, Inhalt nicht", async () => {
  const w = await lockWithCode(newKey(), newCode(), USER);
  const reordered = { kdf: w.kdf, ct: w.ct, iv: w.iv, v: w.v } as Wrap;
  assert.ok(sameWrap(w, reordered));
  assert.ok(!sameWrap(w, { ...w, ct: w.ct.slice(1) }));
  assert.ok(!sameWrap(w, null));
});
