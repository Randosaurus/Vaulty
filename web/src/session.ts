// The opened Schlüssel lives only in this tab's memory: gone when the tab closes, on logout,
// or after 15 minutes without use (then Face ID / Windows Hello opens it again).
// The raw Schlüssel itself is not kept: the data key is a non-extractable WebCrypto key.
// What is derived from it while opening does stay in memory as text until locking: the Stempel
// (proof for the server), the public backup key and, with mail import, the mail key.

import { importDataKey, deriveStamp, stampHash } from "./vault";

let dataKey: CryptoKey | null = null;
let stamp = "";
let stampHashHex = "";
let backupRecipient = "";
let mail: { identity: string; recipient: string } | null = null;
let thisDevice = "";

/** Opens the session. The caller still owns `raw` and wipes it when done. */
export async function unlock(raw: Uint8Array<ArrayBuffer>): Promise<void> {
  const { backupRecipient: recipientOf, mailKeys } = await import("./backup");
  const key = await importDataKey(raw);
  const s = await deriveStamp(raw);
  const hash = await stampHash(s);
  const recipient = await recipientOf(raw);
  const mailKey = await mailKeys(raw);
  dataKey = key;
  stamp = s;
  stampHashHex = hash;
  backupRecipient = recipient;
  mail = mailKey;
  touch();
}

export function isUnlocked(): boolean {
  return dataKey !== null;
}

/** For locking letters and small secrets. */
export function getDataKey(): CryptoKey {
  if (!dataKey) throw new Error("Tresor ist nicht geöffnet.");
  return dataKey;
}

/** Proof of the Schlüssel, sent with every change (api.ts). "" when closed. */
export function getStamp(): string {
  return stamp;
}

/** What the server must have stored as proof_hash. */
export function getStampHash(): string {
  return stampHashHex;
}

/** Passkey (credential id) this device opened the Tresor with, "" if unknown (e.g. Notfallcode). */
export function setThisDevice(credentialId: string): void {
  thisDevice = credentialId;
}
export function getThisDevice(): string {
  return thisDevice;
}

/** Public backup key belonging to the Schlüssel (safe to show and store). */
export function getBackupRecipient(): string {
  return backupRecipient;
}

export function getMailKeys(): { identity: string; recipient: string } {
  if (!mail) throw new Error("Tresor ist nicht geöffnet.");
  return mail;
}

const onLockHandlers: (() => void)[] = [];

/** Caches of opened letters etc. register here and are wiped on lock/logout. */
export function onLock(handler: () => void): void {
  onLockHandlers.push(handler);
}

export function lock(): void {
  dataKey = null;
  stamp = "";
  stampHashHex = "";
  backupRecipient = "";
  mail = null;
  thisDevice = "";
  // One by one: a failing screen must never stop the others from clearing, nor the lock itself (Prüfrunde 8).
  for (const handler of onLockHandlers) {
    try {
      handler();
    } catch (err) {
      console.error(err);
    }
  }
}

// --- Automatisch schließen ----------------------------------------------------

const IDLE_MS = 15 * 60 * 1000;
let lastUse = Date.now();
let onIdle: (() => void) | null = null;

function touch(): void {
  lastUse = Date.now();
}

let swallowUntil = 0;

function checkIdle(): boolean {
  if (dataKey && Date.now() - lastUse > IDLE_MS) {
    lock();
    onIdle?.();
    return true;
  }
  return false;
}

/** Starts watching for inactivity; `handler` shows the opening screen again. */
export function watchIdle(handler: () => void): void {
  onIdle = handler;
  for (const ev of ["pointerdown", "keydown", "wheel", "touchstart"]) {
    window.addEventListener(ev, () => {
      // first check: a tap after a long pause must not count as use (nor reach the old screen)
      if (checkIdle()) swallowUntil = Date.now() + 1500;
      touch();
    }, { passive: true, capture: true });
  }
  window.addEventListener("click", (ev) => {
    if (Date.now() < swallowUntil) {
      ev.stopPropagation();
      ev.preventDefault();
    }
  }, { capture: true });
  // timers sleep in background tabs and on phones: also check when the app comes back
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") checkIdle();
  });
  window.setInterval(checkIdle, 30_000);
}
