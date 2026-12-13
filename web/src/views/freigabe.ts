// Freigabe per QR (Stück 3).
// Asking device (Tresor closed, e.g. a foreign PC): shows a QR code and waits.
// Approving device (phone with Face ID): the camera opens the link, the user confirms with
// Face ID, the phone locks the Schlüssel for the asking device. See vault.ts "Freigabe per QR".

import { encode } from "uqr";
import { ClientResponseError } from "pocketbase";
import {
  pb, currentUserId, createPairing, getPairing, answerPairing, cancelPairing, rememberLogin, getVault, listDevices,
  type VaultRecord, type DeviceRecord,
} from "../api";
import { h, mount, errorMessage } from "../ui";
import {
  newPairingKeys, openPairing, lockForPairing, isPairingPub, openWithPrf, prfSalt, deriveStamp, stampHash,
  newTransferSecret, isTransferSecret, lockForTransfer, openTransfer,
} from "../vault";
import { getPasskeySecret, passkeyError, passkeysSupported, unlockWord, deviceName } from "../passkey";
import * as session from "../session";
import { card, renderAddDevice } from "./vault";

const POLL_MS = 2000;

/** Link inside the QR code. The public key is after "#", so it never reaches the server. */
export function pairingLink(id: string, pub: string): string {
  return `${window.location.origin}/#/freigabe/${id}/${pub}`;
}

/** "#/freigabe/<id>/<public key>" (approve another device) or "#/geraet/<id>/<secret>" (this is the new device). */
export function pairingFromHash(hash: string): { kind: "freigabe" | "geraet"; id: string; key: string } | null {
  const m = hash.match(/^#?\/(freigabe)\/([a-z0-9]{15})\/([A-Za-z0-9_-]{87})$/) ?? hash.match(/^#?\/(geraet)\/([a-z0-9]{15})\/([A-Za-z0-9_-]{43})$/);
  return m ? { kind: m[1] as "freigabe" | "geraet", id: m[2], key: m[3] } : null;
}

/** Black on white on purpose (also in dark mode): phone cameras read that best. */
function qrCanvas(text: string): HTMLCanvasElement {
  const qr = encode(text, { ecc: "M", border: 3 });
  const scale = 6;
  const canvas = h("canvas", { class: "qr", width: String(qr.size * scale), height: String(qr.size * scale), role: "img", "aria-label": "QR-Code" });
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#000";
  qr.data.forEach((row, y) => row.forEach((dark, x) => dark && ctx.fillRect(x * scale, y * scale, scale, scale)));
  return canvas;
}

// --- Asking device -----------------------------------------------------------

/**
 * Shows the QR code until a device with the Schlüssel answers. `onOpened` gets the raw
 * Schlüssel (already checked against the Tresor) and must wipe it.
 */
export function renderPairing(root: HTMLElement, vault: VaultRecord, onBack: () => void, onOpened: (raw: Uint8Array<ArrayBuffer>) => void): void {
  const userId = currentUserId();
  const box = h("div", { class: "qr-box" }, h("p", { class: "muted" }, "Code wird erstellt …"));
  const error = h("p", { class: "error", hidden: true });
  const back = h("button", { type: "button", class: "link-btn" }, "Abbrechen");
  const view = card(
    h("h1", {}, "Mit dem Handy öffnen"),
    h("p", { class: "muted" }, `Scanne den Code mit der Kamera deines Handys und bestätige dort mit ${/iPhone|iPad/.test(navigator.userAgent) ? "Face ID" : "Face ID oder Fingerabdruck"}. Danach ist der Tresor hier offen.`),
    box,
    error,
    back
  );
  mount(root, view);

  let requestId = "";
  let timer = 0;
  const stop = () => window.clearTimeout(timer);
  back.addEventListener("click", () => {
    stop();
    if (requestId) void cancelPairing(requestId).catch(() => {});
    onBack();
  });

  function expired(): void {
    stop();
    const again = h("button", { type: "button", class: "primary wide" }, "Neuen Code anzeigen");
    again.addEventListener("click", () => renderPairing(root, vault, onBack, onOpened));
    box.replaceChildren(h("p", { class: "muted" }, "Der Code ist abgelaufen."), again);
  }

  async function start(): Promise<void> {
    const keys = await newPairingKeys();
    const request = await createPairing(deviceName());
    requestId = request.id;
    const until = Date.now() + request.lifetimeMs;
    box.replaceChildren(qrCanvas(pairingLink(request.id, keys.pub)), h("p", { class: "muted small" }, "Der Code gilt 3 Minuten und nur einmal."));

    const poll = async (): Promise<void> => {
      if (!view.isConnected) return; // user left this screen
      if (Date.now() > until) return expired();
      let answer;
      try {
        answer = await getPairing(request.id);
      } catch {
        timer = window.setTimeout(() => void poll(), POLL_MS * 2); // network hiccup: keep trying
        return;
      }
      if (!view.isConnected) return;
      if (!answer) return expired();
      if (!answer.wrap) {
        timer = window.setTimeout(() => void poll(), POLL_MS);
        return;
      }
      try {
        if (!("epk" in answer.wrap)) throw new Error("Unerwartete Antwort.");
        const raw = await openPairing(answer.wrap, keys.privateKey, userId, request.id);
        // The copy must really be this Tresor's Schlüssel (same check as the Stempel on the server).
        if ((await stampHash(await deriveStamp(raw))) !== vault.proof_hash) {
          raw.fill(0);
          throw new Error("Der übertragene Schlüssel passt nicht zu deinem Tresor.");
        }
        onOpened(raw);
      } catch (err) {
        box.replaceChildren();
        error.textContent = "Freigabe ging nicht: " + errorMessage(err);
        error.hidden = false;
      }
    };
    timer = window.setTimeout(() => void poll(), POLL_MS);
  }

  start().catch((err) => {
    box.replaceChildren();
    error.textContent = "Code konnte nicht erstellt werden: " + errorMessage(err);
    error.hidden = false;
  });
}

// --- Approving device ----------------------------------------------------------

function age(expires: number, lifetimeMs = 3 * 60 * 1000): string {
  const seconds = Math.max(0, Math.round((Date.now() - (expires - lifetimeMs)) / 1000));
  return seconds < 60 ? "gerade eben" : `vor ${Math.round(seconds / 60)} Min.`;
}

/** Opened via the QR link. `onDone` leaves to the normal Tresor. */
export async function renderApprove(root: HTMLElement, id: string, pub: string, onDone: () => void): Promise<void> {
  const userId = currentUserId();
  const word = unlockWord();
  const leave = h("button", { type: "button", class: "link-btn", onclick: onDone }, "Zum Tresor");
  const show = (title: string, text: string, ...more: Node[]) => mount(root, card(h("h1", {}, title), h("p", { class: "muted" }, text), ...more));

  if (!isPairingPub(pub)) return show("Gerät freigeben", "Dieser QR-Code ist beschädigt. Lass dir auf dem anderen Gerät einen neuen anzeigen.", leave);
  mount(root, card(h("p", { class: "muted" }, "Einen Moment …")));
  let request, devices: DeviceRecord[], salt: Uint8Array<ArrayBuffer>;
  try {
    [request, devices, salt] = await Promise.all([getPairing(id, true), pb.collection<DeviceRecord>("devices").getFullList({ filter: pb.filter("owner = {:o}", { o: userId }) }), prfSalt()]);
  } catch (err) {
    return show("Gerät freigeben", "Vaulty ist nicht erreichbar: " + errorMessage(err), leave);
  }
  if (!request || request.answered) return show("Gerät freigeben", "Dieser Code ist abgelaufen oder wurde schon benutzt. Lass dir auf dem anderen Gerät einen neuen anzeigen.", leave);
  if (!devices.length || !passkeysSupported()) {
    return show("Gerät freigeben", "Freigeben geht nur von einem Gerät, das mit einem Passkey freigeschaltet ist (Face ID, Touch ID, Windows Hello oder Fingerabdruck).", leave);
  }

  const error = h("p", { class: "error", hidden: true });
  const go = h("button", { type: "button", class: "primary wide" }, `Mit ${word} freigeben`);
  const cancel = h("button", { type: "button", class: "link-btn" }, "Abbrechen");
  cancel.addEventListener("click", () => {
    void cancelPairing(id).catch(() => {});
    onDone();
  });

  go.addEventListener("click", async () => {
    error.hidden = true;
    go.disabled = true;
    let got;
    try {
      // must be the first awaited call after the tap (iOS)
      got = await getPasskeySecret(devices.map((d) => d.credential_id), salt);
    } catch (err) {
      error.textContent = passkeyError(err);
      error.hidden = false;
      go.disabled = false;
      return;
    }
    try {
      const device = devices.find((d) => d.credential_id === got.credentialId);
      if (!device) throw new Error("Dieser Passkey gehört zu keinem freigeschalteten Gerät.");
      if (!got.secret) throw new Error("Dieses Gerät hat keinen Schlüssel geliefert.");
      const raw = await openWithPrf(device.wrap, got.secret, userId);
      try {
        if (!session.isUnlocked()) {
          await session.unlock(raw); // answering needs the Stempel
          session.setThisDevice(device.credential_id);
        }
        if (got.onThisDevice) rememberLogin();
        const wrap = await lockForPairing(raw, pub, userId, id);
        await answerPairing(id, wrap);
      } finally {
        raw.fill(0);
      }
      show("Freigegeben", "Der Tresor ist auf dem anderen Gerät jetzt offen. Dort entscheidest du, ob es freigeschaltet wird oder nach dem Schließen nichts behält.", h("button", { type: "button", class: "primary wide", onclick: onDone }, "Zum Tresor"));
    } catch (err) {
      error.textContent = err instanceof ClientResponseError && err.status === 404 ? "Der Code ist inzwischen abgelaufen." : "Freigeben ging nicht: " + errorMessage(err);
      error.hidden = false;
      go.disabled = false;
    }
  });

  mount(
    root,
    card(
      h("h1", {}, "Gerät freigeben"),
      h("p", {}, `„${request.name}“ möchte deinen Tresor öffnen (angefragt ${age(request.expires)}).`),
      h("p", { class: "muted" }, "Gib nur frei, wenn du selbst gerade vor diesem Gerät sitzt und den QR-Code eben dort angezeigt bekommen hast. Wer dir einen Code schickt, will an deine Briefe."),
      error,
      go,
      cancel
    )
  );
}

// --- Other way round: this device has the Schlüssel and adds a new one ------------------------

/** Settings → Geräte: Windows Hello / Face ID here, then a QR code for the new device's camera. */
export function newDeviceButton(devices: DeviceRecord[], onFinished: () => void): HTMLElement {
  const userId = currentUserId();
  const word = unlockWord();
  const box = h("div", { class: "new-device" });
  const error = h("p", { class: "error", hidden: true });
  const start = h("button", { type: "button", class: "secondary" }, "Neues Gerät hinzufügen");
  let salt: Uint8Array<ArrayBuffer> | null = null;
  void prfSalt().then((s) => (salt = s));

  const idle = () =>
    box.replaceChildren(
      h("p", { class: "muted small" }, "Neues Handy oder neuer PC? Hier erscheint ein QR-Code."),
      error,
      start
    );

  start.addEventListener("click", async () => {
    error.hidden = true;
    if (!salt || !passkeysSupported() || !devices.length) {
      error.textContent = `Dafür muss dieses Gerät mit ${word} freigeschaltet sein.`;
      error.hidden = false;
      return;
    }
    start.disabled = true;
    let got;
    try {
      // must be the first awaited call after the tap (iOS)
      got = await getPasskeySecret(devices.map((d) => d.credential_id), salt);
    } catch (err) {
      error.textContent = passkeyError(err);
      error.hidden = false;
      start.disabled = false;
      return;
    }
    let requestId = "";
    let link = "";
    let until = 0;
    try {
      const device = devices.find((d) => d.credential_id === got.credentialId);
      if (!device || !got.secret) throw new Error(`Dieses Gerät hat per ${word} keinen Schlüssel geliefert.`);
      const raw = await openWithPrf(device.wrap, got.secret, userId);
      try {
        const request = await createPairing("Neues Gerät");
        requestId = request.id;
        until = Date.now() + request.lifetimeMs;
        const secret = newTransferSecret();
        await answerPairing(request.id, await lockForTransfer(raw, secret, userId, request.id));
        link = `${window.location.origin}/#/geraet/${request.id}/${secret}`;
      } finally {
        raw.fill(0);
      }
    } catch (err) {
      if (requestId) void cancelPairing(requestId).catch(() => {});
      error.textContent = "Ging nicht: " + errorMessage(err);
      error.hidden = false;
      start.disabled = false;
      return;
    }

    const cancel = h("button", { type: "button", class: "link-btn" }, "Abbrechen");
    const done = (text: string) => {
      box.replaceChildren(h("p", {}, text), h("button", { type: "button", class: "secondary", onclick: onFinished }, "Fertig"));
    };
    let stopped = false; // cancelled here: the request is gone, but nobody picked it up
    cancel.addEventListener("click", () => {
      stopped = true;
      void cancelPairing(requestId).catch(() => {});
      start.disabled = false;
      idle();
    });
    box.replaceChildren(
      h("div", { class: "qr-box" },
        qrCanvas(link),
        h("p", { class: "muted small" }, "Mit der Kamera des neuen Geräts scannen, dort anmelden und es freischalten. Der Code gilt 3 Minuten und nur einmal."),
        cancel)
    );
    const poll = async (): Promise<void> => {
      if (stopped || !box.isConnected) return;
      let answer;
      try {
        answer = await getPairing(requestId, true);
      } catch {
        window.setTimeout(() => void poll(), POLL_MS * 2);
        return;
      }
      if (stopped || !box.isConnected) return;
      if (answer) {
        window.setTimeout(() => void poll(), POLL_MS);
        return;
      }
      if (Date.now() < until) done("Das neue Gerät hat den Schlüssel abgeholt. Schalte es dort jetzt frei, dann erscheint es hier in der Liste.");
      else {
        start.disabled = false;
        idle();
        error.textContent = "Der Code ist abgelaufen.";
        error.hidden = false;
      }
    };
    window.setTimeout(() => void poll(), POLL_MS);
  });

  idle();
  return box;
}

/** The new device, opened via "#/geraet/<id>/<secret>": fetches the copy once and opens the Tresor. */
export async function renderReceive(root: HTMLElement, id: string, secret: string, onDone: () => void): Promise<void> {
  const userId = currentUserId();
  const leave = h("button", { type: "button", class: "link-btn", onclick: onDone }, "Zum Tresor");
  const show = (text: string) => mount(root, card(h("h1", {}, "Neues Gerät"), h("p", { class: "muted" }, text), leave));
  if (!isTransferSecret(secret)) return show("Dieser QR-Code ist beschädigt. Lass dir auf dem anderen Gerät einen neuen anzeigen.");
  mount(root, card(h("p", { class: "muted" }, "Einen Moment …")));
  try {
    const [vault, request, devices] = await Promise.all([getVault(), getPairing(id), listDevices()]);
    if (!vault || !request || !request.wrap || "epk" in request.wrap) {
      return show("Dieser Code ist abgelaufen oder wurde schon benutzt. Lass dir auf dem anderen Gerät einen neuen anzeigen.");
    }
    const raw = await openTransfer(request.wrap, secret, userId, id);
    if ((await stampHash(await deriveStamp(raw))) !== vault.proof_hash) {
      raw.fill(0);
      throw new Error("Der übertragene Schlüssel passt nicht zu deinem Tresor.");
    }
    await session.unlock(raw);
    // This way is meant for the user's own new device: no "foreign device" choice here.
    renderAddDevice(root, devices, onDone, `Der Tresor ist offen. Schalte dieses Gerät jetzt frei, dann öffnest du ihn hier künftig mit ${unlockWord()}.`, raw);
  } catch (err) {
    show("Das ging nicht: " + errorMessage(err));
  }
}
