// Backup key: derived from the Schlüssel, stable, and really opens what age locks for it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Encrypter, Decrypter } from "age-encryption";
import { newKey } from "../src/vault.ts";
import { backupIdentity, backupRecipient, RECIPIENT_PATTERN } from "../src/backup.ts";

test("Backup-Schlüssel: immer derselbe für denselben Schlüssel, anderer für anderen", async () => {
  const a = newKey();
  const b = newKey();
  assert.equal(await backupIdentity(a), await backupIdentity(new Uint8Array(a)));
  assert.notEqual(await backupIdentity(a), await backupIdentity(b));
  assert.match(await backupIdentity(a), /^AGE-SECRET-KEY-1[0-9A-Z]+$/);
  assert.match(await backupRecipient(a), RECIPIENT_PATTERN);
});

test("Backup-Kiste: mit dem öffentlichen Teil zu, nur mit dem Schlüssel wieder auf", async () => {
  const key = newKey();
  const box = new Encrypter();
  box.addRecipient(await backupRecipient(key));
  const locked = await box.encrypt(new TextEncoder().encode("Inhalt der Kiste"));

  const open = new Decrypter();
  open.addIdentity(await backupIdentity(key));
  assert.equal(await open.decrypt(locked, "text"), "Inhalt der Kiste");

  const wrong = new Decrypter();
  wrong.addIdentity(await backupIdentity(newKey()));
  await assert.rejects(wrong.decrypt(locked));
});

test("Backup-Seite: Zustand aus Schlüssel und letztem Lauf", async () => {
  const { backupState } = await import("../src/backup-status.ts");
  const now = new Date("2026-12-06T12:00:00Z");
  const run = (o: object) => ({ ok: true, off: false, tried: "2026-12-06T02:04:00Z", last_ok: "2026-12-06T02:04:00Z", target: "OVH", retention: "30 Tage", ...o });
  assert.equal(backupState("", "age1x", null, now), "off");
  assert.equal(backupState("age1y", "age1x", run({}), now), "foreign");
  assert.equal(backupState("age1x", "age1x", null, now), "waiting");
  // switched on during the day: last night's run had no key yet, that is no failure
  assert.equal(backupState("age1x", "age1x", run({ ok: false, off: true, last_ok: "" }), now), "waiting");
  assert.equal(backupState("age1x", "age1x", run({}), now), "ok");
  assert.equal(backupState("age1x", "age1x", run({ ok: false, last_ok: "2026-12-05T02:04:00Z" }), now), "failed");
  assert.equal(backupState("age1x", "age1x", run({ last_ok: "2026-12-05T09:59:00Z" }), now), "stale");
  assert.equal(backupState("age1x", "age1x", run({ last_ok: "2026-12-05T10:01:00Z" }), now), "ok");
});
