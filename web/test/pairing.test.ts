// Freigabe per QR (web/src/vault.ts, Stück 3). Run: cd web; npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { newKey, newPairingKeys, isPairingPub, lockForPairing, openPairing, equalBytes } from "../src/vault.ts";

test("Freigabe: das fragende Gerät bekommt genau den Schlüssel", async () => {
  const key = newKey();
  const asking = await newPairingKeys();
  assert.ok(isPairingPub(asking.pub));
  const wrap = await lockForPairing(key, asking.pub, "user1", "req1");
  assert.ok(isPairingPub(wrap.epk));
  const opened = await openPairing(wrap, asking.privateKey, "user1", "req1");
  assert.ok(equalBytes(opened, key));
});

test("Freigabe: anderes Gerät, andere Anfrage oder anderes Konto öffnen nichts", async () => {
  const key = newKey();
  const asking = await newPairingKeys();
  const stranger = await newPairingKeys();
  const wrap = await lockForPairing(key, asking.pub, "user1", "req1");
  await assert.rejects(openPairing(wrap, stranger.privateKey, "user1", "req1"));
  await assert.rejects(openPairing(wrap, asking.privateKey, "user1", "req2"));
  await assert.rejects(openPairing(wrap, asking.privateKey, "user2", "req1"));
  const ct = wrap.ct.slice(0, -2) + (wrap.ct.endsWith("AA") ? "BA" : "AA");
  await assert.rejects(openPairing({ ...wrap, ct }, asking.privateKey, "user1", "req1"));
});

test("Freigabe: kaputte Schlüssel im QR-Code werden abgelehnt", async () => {
  assert.ok(!isPairingPub(""));
  assert.ok(!isPairingPub("A".repeat(87))); // does not start with 0x04
  assert.ok(!isPairingPub("BA" + "A".repeat(86)));
  await assert.rejects(lockForPairing(newKey(), "A".repeat(87), "u", "r"));
});

test("Neues Gerät: der Code im QR öffnet die Kopie, sonst nichts", async () => {
  const { newTransferSecret, isTransferSecret, lockForTransfer, openTransfer } = await import("../src/vault.ts");
  const key = newKey();
  const secret = newTransferSecret();
  assert.ok(isTransferSecret(secret));
  const wrap = await lockForTransfer(key, secret, "user1", "req1");
  assert.ok(equalBytes(await openTransfer(wrap, secret, "user1", "req1"), key));
  await assert.rejects(openTransfer(wrap, newTransferSecret(), "user1", "req1"));
  await assert.rejects(openTransfer(wrap, secret, "user1", "req2"));
  await assert.rejects(openTransfer(wrap, secret, "user2", "req1"));
  await assert.rejects(openTransfer(wrap, "kurz", "user1", "req1"));
});
