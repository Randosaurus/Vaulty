// Neuen Notfallcode erzeugen (Einstellungen). Words for the user: Schlüssel, Passkey, Notfallcode.
// - two questions first, so no slip forces a new engraving
// - the Schlüssel is opened once more (Face ID / Windows Hello or the old Notfallcode): the app does
//   not keep it, but the new copy has to be locked with it
// - the old code stays valid until the new one passed the probe; cancelling changes nothing
// - while swapping, nothing can be cancelled; the swap itself lives in emergency-swap.ts (Prüfrunde 3, A1)

import { currentUserId, getVault, listDevices, saveEmergency, type DeviceRecord, type VaultRecord } from "../api";
import { EmergencySwap } from "../emergency-swap";
import { h, mountOpen, errorMessage } from "../ui";
import { newCode, codeBlocks, normalizeCode, openWithCode, openWithPrf, prfSalt, deriveStamp } from "../vault";
import { getPasskeySecret, passkeyError, passkeysSupported, unlockWord } from "../passkey";
import { card, busy, codeInput, codeShapeError } from "./vault";
import * as session from "../session";

/** Shown wherever the outcome of a swap is not known yet. */
const UNCLEAR = "Ob schon der neue Notfallcode gilt, ist noch unklar. Heb den alten und den neuen auf. Erzeugst du später noch einmal einen neuen Notfallcode, ist es wieder eindeutig.";

/** "Keine Verbindung" -> "Keine Verbindung." so a second sentence can follow. */
const sentence = (text: string) => (/[.!?]$/.test(text) ? text : text + ".");

export async function renderNewCode(root: HTMLElement, done: () => void): Promise<void> {
  const userId = currentUserId();
  const word = unlockWord();
  let raw: Uint8Array<ArrayBuffer> | null = null;
  let code = "";
  let swap: EmergencySwap<VaultRecord> | null = null;
  let swapping = false;
  const leave = () => {
    if (swapping) return;
    // After an unclear swap the new code may already be the valid one (Prüfrunde 4): say so before leaving.
    if (swap?.pending && !confirm(UNCLEAR + " Trotzdem abbrechen?")) return;
    raw?.fill(0);
    raw = null;
    code = "";
    done();
  };
  const cancel = () => h("button", { type: "button", class: "link-btn", onclick: leave }, "Abbrechen");

  let devices: DeviceRecord[] = [];
  try {
    devices = await listDevices();
  } catch (err) {
    mountOpen(root, card(h("h1", {}, "Neuer Notfallcode"), h("p", { class: "error" }, errorMessage(err)), cancel()));
    return;
  }

  /**
   * The opened key must be the one this Tresor uses (compared via the Stempel). `vault` is the state it was
   * opened from: only that Notfall-Kopie gets replaced later.
   */
  const accept = async (opened: Uint8Array<ArrayBuffer>, vault: VaultRecord | null): Promise<void> => {
    if (!vault || (await deriveStamp(opened)) !== session.getStamp()) {
      opened.fill(0);
      throw new Error(vault ? "Das ist nicht der Schlüssel dieses Tresors." : "Tresor nicht geladen.");
    }
    swap = new EmergencySwap(vault.emergency, getVault, saveEmergency);
    raw = opened;
    code = newCode();
    showCode();
  };

  // ---- 2. Rückfrage ----
  function sure(): void {
    mountOpen(
      root,
      card(
        h("h1", {}, "Neuer Notfallcode"),
        h(
          "p",
          { class: "muted" },
          "Du bekommst einen neuen Notfallcode und musst ihn neu aufschreiben bzw. gravieren. Der alte gilt noch, bis der neue die Probe bestanden hat. Danach gilt nur noch der neue."
        ),
        h("button", { type: "button", class: "primary wide", onclick: openKey }, "Ja, neuen Notfallcode erzeugen"),
        cancel()
      )
    );
  }

  // ---- Schlüssel einmal öffnen ----
  function openKey(): void {
    const error = h("p", { class: "error", hidden: true });
    let salt: Uint8Array<ArrayBuffer> | null = null;
    void prfSalt().then((s) => (salt = s));
    const viaPasskey = h("button", { type: "button", class: "primary wide" }, `Mit ${word} bestätigen`);
    viaPasskey.addEventListener("click", async () => {
      error.hidden = true;
      if (!salt || !passkeysSupported() || !devices.length) {
        error.textContent = `Hier geht ${word} nicht. Bitte mit dem bisherigen Notfallcode bestätigen.`;
        error.hidden = false;
        return;
      }
      viaPasskey.disabled = true;
      let got;
      try {
        // must be the first awaited call after the tap (iOS)
        got = await getPasskeySecret(devices.map((d) => d.credential_id), salt);
      } catch (err) {
        error.textContent = passkeyError(err);
        error.hidden = false;
        viaPasskey.disabled = false;
        return;
      }
      try {
        const device = devices.find((d) => d.credential_id === got.credentialId);
        if (!device || !got.secret) throw new Error(`${word} hat den Schlüssel nicht freigegeben.`);
        const opened = await openWithPrf(device.wrap, got.secret, userId);
        let vault: VaultRecord | null = null;
        try {
          vault = await getVault();
        } catch (err) {
          opened.fill(0);
          throw err;
        }
        await accept(opened, vault);
      } catch (err) {
        error.textContent = errorMessage(err);
        error.hidden = false;
        viaPasskey.disabled = false;
      }
    });
    const withOld = h("button", { type: "button", class: "link-btn", onclick: oldCode }, "Mit dem bisherigen Notfallcode bestätigen");
    mountOpen(
      root,
      card(
        h("h1", {}, "Bestätigen"),
        h("p", { class: "muted" }, "Für den neuen Notfallcode braucht die App deinen Schlüssel noch einmal."),
        error,
        devices.length ? viaPasskey : null,
        withOld,
        cancel()
      )
    );
  }

  function oldCode(): void {
    const input = codeInput();
    const error = h("p", { class: "error", hidden: true });
    const go = h("button", { type: "button", class: "primary wide" }, "Bestätigen");
    const run = async () => {
      error.hidden = true;
      const shape = codeShapeError(input.value);
      if (shape) {
        error.textContent = shape;
        error.hidden = false;
        return;
      }
      busy(go, true, "Wird geprüft …");
      try {
        const vault = await getVault();
        let opened: Uint8Array<ArrayBuffer>;
        try {
          opened = await openWithCode(vault!.emergency, normalizeCode(input.value)!, userId);
        } catch {
          throw new Error("Der bisherige Notfallcode stimmt nicht.");
        }
        input.value = "";
        await accept(opened, vault);
      } catch (err) {
        error.textContent = errorMessage(err);
        error.hidden = false;
        busy(go, false);
      }
    };
    go.addEventListener("click", () => void run());
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") void run();
    });
    mountOpen(root, card(h("h1", {}, "Bisheriger Notfallcode"), h("p", { class: "muted" }, "Tipp deinen bisherigen Notfallcode ein."), input, error, go, cancel()));
    input.focus();
  }

  // ---- neuen Code zeigen ----
  function showCode(): void {
    const blocks = codeBlocks(code);
    const check = h("input", { type: "checkbox" });
    const next = h("button", { type: "button", class: "primary wide", disabled: true, onclick: showProbe }, "Weiter");
    check.addEventListener("change", () => (next.disabled = !check.checked));
    mountOpen(
      root,
      card(
        h("h1", {}, "Dein neuer Notfallcode"),
        h("div", { class: "code-grid", "aria-label": "Notfallcode" }, h("div", {}, blocks.slice(0, 3).join(" - ")), h("div", {}, blocks.slice(3).join(" - "))),
        h("p", { class: swap?.pending ? "error" : "muted" }, swap?.pending ? UNCLEAR : "Schreib ihn ab. Er wird nur dieses eine Mal angezeigt. Noch gilt der alte."),
        h("label", { class: "check" }, check, h("span", {}, "Ich habe ihn aufgeschrieben")),
        next,
        cancel()
      )
    );
  }

  // ---- Probe, dann tauschen ----
  function showProbe(): void {
    const input = codeInput();
    const error = h("p", { class: "error", hidden: true });
    const go = h("button", { type: "button", class: "primary wide" }, "Prüfen und tauschen");
    const again = h("button", { type: "button", class: "link-btn", onclick: showCode }, "Code nochmal anzeigen");
    const stop = cancel();
    const lockButtons = (on: boolean) => {
      swapping = on;
      again.disabled = on;
      stop.disabled = on;
    };
    const run = async () => {
      if (swapping) return; // Enter and the button only once
      error.hidden = true;
      const shape = codeShapeError(input.value);
      if (shape) {
        error.textContent = shape;
        error.hidden = false;
        return;
      }
      if (normalizeCode(input.value) !== code) {
        error.textContent = "Das ist nicht der neue Code. Vergleich ihn Zeichen für Zeichen mit deinem Zettel.";
        error.hidden = false;
        return;
      }
      if (!raw || !swap) return;
      busy(go, true, "Wird getauscht …");
      lockButtons(true);
      let result;
      try {
        result = await swap.run(raw, code, userId, session.getStamp());
      } catch (err) {
        result = swap.pending ? { state: "unklar" as const, error: err } : { state: "alt" as const, error: err };
      }
      lockButtons(false);
      busy(go, false);
      switch (result.state) {
        case "neu":
          input.value = "";
          raw?.fill(0);
          raw = null;
          code = "";
          finished();
          return;
        case "alt":
          error.textContent = "Tauschen ging nicht: " + sentence(errorMessage(result.error)) + " Es gilt weiterhin der alte Notfallcode.";
          break;
        case "woanders":
          error.textContent = "Der Notfallcode wurde inzwischen auf einem anderen Gerät geändert. Bitte abbrechen und neu laden.";
          go.disabled = true;
          break;
        case "unklar":
          error.textContent =
            "Ob der Tausch geklappt hat, ist unklar (" + errorMessage(result.error) + "). Bitte nochmal „Prüfen und tauschen“ tippen, sobald die Verbindung wieder da ist. Die App sieht dann nach, welcher Code gilt.";
          break;
      }
      error.hidden = false;
    };
    go.addEventListener("click", () => void run());
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") void run();
    });
    mountOpen(
      root,
      card(h("h1", {}, "Probe"), h("p", { class: "muted" }, "Tipp den neuen Notfallcode von deinem Zettel ab."), input, error, go, again, stop)
    );
    input.focus();
  }

  function finished(): void {
    mountOpen(
      root,
      card(
        h("h1", {}, "Fertig"),
        h("p", { class: "muted" }, "Ab jetzt gilt nur noch der neue Notfallcode. Den alten Zettel kannst du vernichten."),
        h(
          "p",
          { class: "muted small" },
          "Hinweis: Backups der letzten 30 Tage enthalten noch die alte Notfall-Kopie und lassen sich bis zu ihrem Ablauf auch mit dem alten Code öffnen. Dafür bräuchte man zusätzlich Zugang zum Backup-Speicher."
        ),
        h("button", { type: "button", class: "primary wide", onclick: leave }, "Zurück zu den Einstellungen")
      )
    );
  }

  sure();
}
