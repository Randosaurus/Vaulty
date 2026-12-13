// Backup key (age, https://age-encryption.org).
// The server packs everything each night and locks the box for a public "recipient" only:
// it can close the box but never open it again. The matching private key (identity) is not
// stored anywhere: it is derived from the Schlüssel, so whoever can open the Schlüssel
// (a device, or the Notfallcode) can open every backup too. Used by the app (Einstellungen)
// and by the restore tool (tools/restore.ts), so this file must not touch the browser DOM.

import { bech32 } from "@scure/base";
import { identityToRecipient } from "age-encryption";

async function ageIdentity(rawKey: Uint8Array<ArrayBuffer>, purpose: string): Promise<string> {
  const base = await crypto.subtle.importKey("raw", rawKey, "HKDF", false, ["deriveBits"]);
  const info = new TextEncoder().encode(`tresor/v1/${purpose}-age`);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info }, base, 256);
  return bech32.encodeFromBytes("AGE-SECRET-KEY-", new Uint8Array(bits)).toUpperCase();
}

/** age identity ("AGE-SECRET-KEY-1…") belonging to this Schlüssel. Never leaves the device. */
export function backupIdentity(rawKey: Uint8Array<ArrayBuffer>): Promise<string> {
  return ageIdentity(rawKey, "backup");
}

export async function mailKeys(rawKey: Uint8Array<ArrayBuffer>): Promise<{ identity: string; recipient: string }> {
  const identity = await ageIdentity(rawKey, "mail");
  return { identity, recipient: await identityToRecipient(identity) };
}

/** Public age recipient ("age1…") for the server. Safe to store in the clear. */
export async function backupRecipient(rawKey: Uint8Array<ArrayBuffer>): Promise<string> {
  return identityToRecipient(await backupIdentity(rawKey));
}

export const RECIPIENT_PATTERN = /^age1[02-9ac-hj-np-z]{58}$/;
