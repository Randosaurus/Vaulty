// Setting up the Schlüssel (first device) and opening it on every app start.
// Words for the user: Schlüssel, Passkey, Notfallcode. Nothing else.

import { pb, confirmLogout, currentUserId, saveVault, reloadVault, confirmVault, addDevice, rememberLogin, type VaultRecord, type DeviceRecord } from "../api";
import { renderPairing } from "./freigabe";
import { h, mount, errorMessage, authLogo } from "../ui";
import {
  newKey, newCode, codeBlocks, normalizeCode, invalidCodeChar, lockWithCode, openWithCode,
  lockWithPrf, openWithPrf, prfSalt, equalBytes, b64u, deriveStamp, stampHash, CODE_LENGTH,
} from "../vault";
import { createPasskey, getPasskeySecret, passkeyError, passkeysSupported, unlockWord, deviceName } from "../passkey";
import * as session from "../session";

export function card(...children: (Node | string | null | false | (Node | null | false)[])[]): HTMLElement {
  return h("main", { class: "auth" }, h("div", { class: "auth-card vault-card" }, authLogo(), ...children));
}

export function busy(button: HTMLButtonElement, on: boolean, text?: string): void {
  if (on) {
    button.dataset.label = button.textContent ?? "";
    button.textContent = text ?? "Einen Moment …";
  } else if (button.dataset.label) {
    button.textContent = button.dataset.label;
  }
  button.disabled = on;
}

export function codeInput(): HTMLInputElement {
  return h("input", {
    type: "text",
    autocomplete: "off",
    autocapitalize: "characters",
    spellcheck: "false",
    class: "code-input",
    placeholder: "XXXX-XXXX-XXXX-XXXX-XXXX-XXXX",
  });
}

/** Checks the typed code's shape; returns an error text or "". */
export function codeShapeError(input: string): string {
  const bad = invalidCodeChar(input);
  if (bad) return `„${bad}“ kommt im Notfallcode nicht vor. Prüf den Zettel.`;
  if (!normalizeCode(input)) return `Der Notfallcode hat ${CODE_LENGTH} Zeichen (6 Blöcke à 4).`;
  return "";
}

function logoutLink(onDone: () => void): HTMLElement {
  return h(
    "button",
    {
      type: "button",
      class: "link-btn",
      onclick: () => confirmLogout(onDone),
    },
    "Abmelden"
  );
}

// --- Einrichten --------------------------------------------------------------

export function renderVaultSetup(root: HTMLElement, existing: VaultRecord | null, onDone: () => void): void {
  const userId = currentUserId();
  let vault = existing; // an unconfirmed earlier attempt is simply replaced
  let key: Uint8Array<ArrayBuffer> | null = null;
  let code = "";

  function intro(): void {
    const start = h("button", { type: "button", class: "primary wide" }, "Einrichten");
    start.addEventListener("click", () => {
      key = newKey();
      code = newCode();
      showCode();
    });
    mount(
      root,
      card(
        h("h1", {}, "Tresor einrichten"),
        h("p", { class: "muted" }, "Deine Briefe werden verschlossen. Den Schlüssel dazu haben nur deine Geräte, der Server nie."),
        start,
        logoutLink(onDone)
      )
    );
  }

  function showCode(): void {
    const blocks = codeBlocks(code);
    const check = h("input", { type: "checkbox" });
    const next = h("button", { type: "button", class: "primary wide", disabled: true }, "Weiter");
    const error = h("p", { class: "error", hidden: true });
    check.addEventListener("change", () => (next.disabled = !check.checked));
    next.addEventListener("click", async () => {
      error.hidden = true;
      busy(next, true);
      try {
        const wrap = await lockWithCode(key!, code, userId);
        vault = await saveVault(vault, wrap, await stampHash(await deriveStamp(key!)));
        showProbe();
      } catch (err) {
        error.textContent = "Speichern nicht möglich: " + errorMessage(err);
        error.hidden = false;
        busy(next, false);
      }
    });
    mount(
      root,
      card(
        h("h1", {}, "Dein Notfallcode"),
        h(
          "div",
          { class: "code-grid", "aria-label": "Notfallcode" },
          h("div", {}, blocks.slice(0, 3).join(" - ")),
          h("div", {}, blocks.slice(3).join(" - "))
        ),
        h("p", { class: "muted" }, "Schreib ihn ab. Mit ihm kommst du an deine Briefe, wenn alle Geräte weg sind. Er wird nur dieses eine Mal angezeigt."),
        h("label", { class: "check" }, check, h("span", {}, "Ich habe ihn aufgeschrieben")),
        error,
        next
      )
    );
  }

  function showProbe(): void {
    const input = codeInput();
    const check = h("button", { type: "button", class: "primary wide" }, "Prüfen");
    const error = h("p", { class: "error", hidden: true });
    const again = h("button", { type: "button", class: "link-btn" }, "Code nochmal anzeigen");
    again.addEventListener("click", showCode);

    const run = async (): Promise<void> => {
      error.hidden = true;
      const shape = codeShapeError(input.value);
      if (shape) {
        error.textContent = shape;
        error.hidden = false;
        return;
      }
      busy(check, true, "Wird geprüft …");
      try {
        // Real test: open the copy that is actually stored on the server.
        const stored = await reloadVault(vault!.id);
        let opened: Uint8Array<ArrayBuffer>;
        try {
          opened = await openWithCode(stored.emergency, normalizeCode(input.value)!, userId);
        } catch {
          throw new Error("Der Code stimmt nicht. Vergleich ihn Zeichen für Zeichen mit dem Zettel.");
        }
        if (!equalBytes(opened, key!)) throw new Error("Die gespeicherte Kopie passt nicht. Bitte nochmal einrichten.");
        opened.fill(0);
        await session.unlock(key!); // confirming already needs the Stempel
        try {
          await confirmVault(vault!.id);
        } catch (err) {
          session.lock();
          throw err;
        }
        input.value = "";
        code = "";
        showDevice();
      } catch (err) {
        error.textContent = errorMessage(err);
        error.hidden = false;
        busy(check, false);
      }
    };
    check.addEventListener("click", () => void run());
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") void run();
    });

    mount(
      root,
      card(
        h("h1", {}, "Probe"),
        h("p", { class: "muted" }, "Tipp den Notfallcode von deinem Zettel ab. Groß- und Kleinschreibung und Striche sind egal."),
        input,
        error,
        check,
        again
      )
    );
    input.focus();
  }

  function showDevice(): void {
    renderAddDevice(root, [], onDone, "Fertig. Jetzt noch dieses Gerät freischalten, damit du den Tresor hier künftig mit " + unlockWord() + " öffnest.", key!);
    key = null;
  }

  intro();
}

// --- Gerät freischalten (after setup, or after opening with the Notfallcode) ---
// The raw Schlüssel is needed once more here (to lock this device's copy) and wiped afterwards.

// foreign: opened via QR or Notfallcode, possibly on someone else's PC. Then "no" means: keep
// nothing here (the login already lives only in this tab, see TresorAuthStore in api.ts).
export function renderAddDevice(root: HTMLElement, existing: DeviceRecord[], onDone: () => void, text: string, raw: Uint8Array<ArrayBuffer>, foreign = false): void {
  const userId = currentUserId();
  const email = String(pb.authStore.record?.email ?? "");
  const word = unlockWord();
  const error = h("p", { class: "error", hidden: true });
  const info = h("p", { class: "muted", hidden: true });
  const go = h("button", { type: "button", class: "primary wide" }, `Mit ${word} freischalten`);
  const later = h("button", { type: "button", class: "link-btn" }, foreign ? "Nein, fremdes Gerät" : "Nicht jetzt");
  const leave = () => {
    raw.fill(0);
    onDone();
  };
  later.addEventListener("click", leave);
  // Closed (15 minutes, logout) while this question is open: the raw Schlüssel must not stay in memory.
  session.onLock(() => raw.fill(0));

  let salt: Uint8Array<ArrayBuffer> | null = null;
  void prfSalt().then((s) => (salt = s));

  // Own copy of the Schlüssel (Prüfrunde 3, A1): "Nicht jetzt" or closing meanwhile wipes `raw`, and a wiped
  // buffer must never be locked as this device's copy. It is checked against the Stempel before it is sent.
  async function finish(credentialId: string, secret: ArrayBuffer): Promise<void> {
    const key = raw.slice();
    later.disabled = true;
    try {
      const stamp = session.getStamp();
      if (!stamp || (await deriveStamp(key)) !== stamp) throw new Error("Vaulty wurde inzwischen geschlossen. Bitte neu öffnen.");
      const wrap = await lockWithPrf(key, secret, userId);
      await addDevice(deviceName(), credentialId, b64u(salt!), wrap);
    } finally {
      key.fill(0);
      later.disabled = false;
    }
    session.setThisDevice(credentialId);
    rememberLogin();
    raw.fill(0);
    mount(
      root,
      card(
        h("h1", {}, "Fertig"),
        h("p", { class: "muted" }, `Dieses Gerät ist freigeschaltet. Beim nächsten Öffnen reicht ${word}.`),
        h("button", { type: "button", class: "primary wide", onclick: leave }, "Zum Tresor")
      )
    );
  }

  go.addEventListener("click", async () => {
    error.hidden = true;
    if (!salt || !passkeysSupported()) {
      error.textContent = "Dieses Gerät kann keine Passkeys. Du öffnest den Tresor hier mit dem Notfallcode.";
      error.hidden = false;
      return;
    }
    go.disabled = true;
    let created;
    try {
      // must be the first awaited call after the tap (iOS)
      created = await createPasskey({ userId, email, salt, exclude: existing.map((d) => d.credential_id) });
    } catch (err) {
      error.textContent = passkeyError(err);
      error.hidden = false;
      go.disabled = false;
      return;
    }
    try {
      if (created.secret) {
        await finish(created.credentialId, created.secret);
        return;
      }
      if (created.prfEnabled === false) {
        error.textContent = `Dieses Gerät kann den Schlüssel nicht per ${word} öffnen. Du öffnest den Tresor hier mit dem Notfallcode.`;
        error.hidden = false;
        return;
      }
      // Some devices only hand out the secret on the next use: one more tap.
      const credentialId = created.credentialId;
      info.textContent = `Passkey angelegt. Zum Abschluss einmal mit ${word} bestätigen.`;
      info.hidden = false;
      const confirm = h("button", { type: "button", class: "primary wide" }, `Mit ${word} bestätigen`);
      confirm.addEventListener("click", async () => {
        error.hidden = true;
        confirm.disabled = true;
        try {
          const got = await getPasskeySecret([credentialId], salt!);
          if (!got.secret) throw new Error(`Dieses Gerät kann den Schlüssel nicht per ${word} öffnen.`);
          await finish(credentialId, got.secret);
        } catch (err) {
          error.textContent = (err as { name?: string }).name ? passkeyError(err) : errorMessage(err);
          error.hidden = false;
          confirm.disabled = false;
        }
      });
      go.replaceWith(confirm);
    } catch (err) {
      error.textContent = "Speichern nicht möglich: " + errorMessage(err);
      error.hidden = false;
      go.disabled = false;
    }
  });

  mount(root, card(h("h1", {}, foreign ? "Dieses Gerät freischalten?" : "Gerät freischalten"), h("p", { class: "muted" }, text), info, error, go, later));
}

// --- Öffnen bei jedem App-Start ---------------------------------------------

export function renderUnlock(root: HTMLElement, vault: VaultRecord, devices: DeviceRecord[], onDone: () => void): void {
  const userId = currentUserId();
  const word = unlockWord();
  const error = h("p", { class: "error", hidden: true });
  let salt: Uint8Array<ArrayBuffer> | null = null;
  void prfSalt().then((s) => (salt = s));

  const open = h("button", { type: "button", class: "primary wide" }, `Mit ${word} öffnen`);
  const withCode = h("button", { type: "button", class: "link-btn" }, "Mit Notfallcode öffnen");
  withCode.addEventListener("click", () => renderCodeUnlock(root, vault, devices, onDone));
  const withPhone = h("button", { type: "button", class: "secondary wide" }, /iPhone|iPad|Android/.test(navigator.userAgent) ? "Mit anderem Gerät öffnen" : "Mit dem Handy öffnen");
  withPhone.addEventListener("click", () =>
    renderPairing(root, vault, () => renderUnlock(root, vault, devices, onDone), async (raw) => {
      await session.unlock(raw);
      renderAddDevice(root, devices, onDone, foreignText(), raw, true);
    })
  );

  open.addEventListener("click", async () => {
    error.hidden = true;
    if (!salt || !passkeysSupported()) {
      error.textContent = "Dieses Gerät kann keine Passkeys. Bitte mit dem Notfallcode öffnen.";
      error.hidden = false;
      return;
    }
    open.disabled = true;
    let got;
    try {
      // must be the first awaited call after the tap (iOS)
      got = await getPasskeySecret(devices.map((d) => d.credential_id), salt);
    } catch (err) {
      error.textContent = passkeyError(err);
      error.hidden = false;
      open.disabled = false;
      return;
    }
    try {
      const device = devices.find((d) => d.credential_id === got.credentialId);
      if (!device) throw new Error("Dieser Passkey gehört zu keinem freigeschalteten Gerät.");
      if (!got.secret) throw new Error(`Dieses Gerät hat beim Öffnen keinen Schlüssel geliefert.`);
      const raw = await openWithPrf(device.wrap, got.secret, userId);
      await session.unlock(raw);
      session.setThisDevice(device.credential_id);
      raw.fill(0);
      if (got.onThisDevice) rememberLogin(); // passkey stored here: this is the user's device
      onDone();
    } catch (err) {
      error.textContent = errorMessage(err);
      error.hidden = false;
      open.disabled = false;
    }
  });

  mount(
    root,
    card(
      h("h1", {}, "Tresor öffnen"),
      devices.length
        ? [h("p", { class: "muted" }, "Deine Briefe sind verschlossen. Zum Entsperren Passkey verwenden oder den QR-Code scannen."), error, open, withPhone, withCode]
        : [h("p", { class: "muted" }, "Auf keinem Gerät ist bisher ein Passkey freigeschaltet."), error, h("button", { type: "button", class: "primary wide", onclick: () => renderCodeUnlock(root, vault, devices, onDone) }, "Mit Notfallcode öffnen")],
      logoutLink(onDone)
    )
  );
}

export function foreignText(): string {
  return `Der Tresor ist offen. Ist das dein eigenes Gerät, schalte es frei: Dann reicht hier künftig ${unlockWord()}. ` +
    "Auf einem fremden Gerät wählst du „Nein“: Dann bleibt hier nichts gespeichert, und mit dem Schließen des Tabs bist du auch abgemeldet.";
}

function renderCodeUnlock(root: HTMLElement, vault: VaultRecord, devices: DeviceRecord[], onDone: () => void): void {
  const userId = currentUserId();
  const input = codeInput();
  const error = h("p", { class: "error", hidden: true });
  const go = h("button", { type: "button", class: "primary wide" }, "Öffnen");
  const back = h("button", { type: "button", class: "link-btn" }, "Zurück");
  back.addEventListener("click", () => renderUnlock(root, vault, devices, onDone));

  const run = async (): Promise<void> => {
    error.hidden = true;
    const shape = codeShapeError(input.value);
    if (shape) {
      error.textContent = shape;
      error.hidden = false;
      return;
    }
    busy(go, true, "Wird geöffnet …");
    try {
      const raw = await openWithCode(vault.emergency, normalizeCode(input.value)!, userId);
      input.value = "";
      await session.unlock(raw);
      renderAddDevice(root, devices, onDone, foreignText(), raw, true);
    } catch {
      error.textContent = "Der Notfallcode stimmt nicht.";
      error.hidden = false;
      busy(go, false);
    }
  };
  go.addEventListener("click", () => void run());
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") void run();
  });

  mount(root, card(h("h1", {}, "Mit Notfallcode öffnen"), h("p", { class: "muted" }, "Tipp den Notfallcode ein."), input, error, go, back));
  input.focus();
}
