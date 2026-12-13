// Passkeys with the WebAuthn PRF extension: the device's passkey hands out a secret after
// Face ID / Windows Hello, and that secret opens this device's copy of the Schlüssel.
// iOS Safari only allows these calls directly after a tap: callers must make createPasskey /
// getPasskeySecret the FIRST awaited call in their click handler (prepare everything before).

import { b64u, unb64u } from "./vault";

export interface PasskeyResult {
  credentialId: string;
  /** PRF secret, if the device delivered one. */
  secret: ArrayBuffer | null;
  /** false: device says it cannot do PRF; undefined: device did not say. */
  prfEnabled: boolean | undefined;
  /** true only for a passkey stored on this device (not one from a phone held next to it). */
  onThisDevice?: boolean;
}

type PrfExtension = { prf?: { enabled?: boolean; results?: { first?: ArrayBuffer } } };

function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(new ArrayBuffer(n)));
}

export function passkeysSupported(): boolean {
  return window.isSecureContext && typeof window.PublicKeyCredential === "function";
}

/** What the user calls the unlock on this device. */
export function unlockWord(): string {
  const ua = navigator.userAgent;
  // An iPad calls itself a Mac; it is told apart by its touch screen. A real Mac has Touch ID (or its
  // password), never Face ID.
  if (/iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "Face ID";
  if (/Macintosh/.test(ua)) return "Touch ID";
  if (/Windows/.test(ua)) return "Windows Hello";
  if (/Android/.test(ua)) return "Fingerabdruck";
  return "Passkey";
}

export function deviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Macintosh/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows-PC";
  if (/Android/.test(ua)) return "Android";
  return "Gerät";
}

export async function createPasskey(opts: {
  userId: string;
  email: string;
  salt: Uint8Array<ArrayBuffer>;
  exclude: string[];
}): Promise<PasskeyResult> {
  const cred = (await navigator.credentials.create({
    publicKey: {
      rp: { name: "Vaulty", id: location.hostname },
      user: { id: new TextEncoder().encode(opts.userId), name: opts.email || "Vaulty", displayName: "Vaulty" },
      challenge: randomBytes(32),
      pubKeyCredParams: [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 },
      ],
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      excludeCredentials: opts.exclude.map((id) => ({ type: "public-key" as const, id: unb64u(id) })),
      extensions: { prf: { eval: { first: opts.salt } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error("Kein Passkey angelegt.");
  const ext = cred.getClientExtensionResults() as PrfExtension;
  return {
    credentialId: b64u(cred.rawId),
    secret: ext.prf?.results?.first ?? null,
    prfEnabled: ext.prf?.enabled,
  };
}

/** Face ID / Windows Hello with one of the given passkeys; returns which one and its secret. */
export async function getPasskeySecret(credentialIds: string[], salt: Uint8Array<ArrayBuffer>): Promise<PasskeyResult> {
  const cred = (await navigator.credentials.get({
    publicKey: {
      challenge: randomBytes(32),
      rpId: location.hostname,
      userVerification: "required",
      allowCredentials: credentialIds.map((id) => ({ type: "public-key" as const, id: unb64u(id) })),
      extensions: { prf: { eval: { first: salt } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error("Kein Passkey ausgewählt.");
  const ext = cred.getClientExtensionResults() as PrfExtension;
  // "cross-platform" = e.g. the iPhone via Windows' "use another device" dialog: then this PC is not the user's own
  return { credentialId: b64u(cred.rawId), secret: ext.prf?.results?.first ?? null, prfEnabled: ext.prf?.enabled, onThisDevice: cred.authenticatorAttachment === "platform" };
}

/** Plain-language message for WebAuthn errors. */
export function passkeyError(err: unknown): string {
  const name = (err as { name?: string })?.name;
  if (name === "NotAllowedError") return "Abgebrochen, oder auf diesem Gerät gibt es keinen Passkey für den Tresor.";
  if (name === "InvalidStateError") return "Dieses Gerät ist schon freigeschaltet.";
  if (name === "SecurityError") return "Passkeys gehen nur über die richtige Adresse (https bzw. localhost).";
  return (err as { message?: string })?.message || "Unbekannter Fehler beim Passkey.";
}
