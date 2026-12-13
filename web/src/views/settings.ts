// Each settings page loads and updates only its own controls.

import { pb, getVault, getBackupStatus, listDevices, currentUserId, formatDate, saveBackupRecipient, changePassword, requestEmailChange, deleteDevice, type DeviceRecord } from "../api";
import { renderNewCode } from "./notfallcode";
import { getApiKey, setApiKey, getAiNotes, setAiNotes, MAX_AI_NOTES } from "../ai";
import { openWithCode, normalizeCode, invalidCodeChar, deriveStamp, CODE_LENGTH } from "../vault";
import * as session from "../session";
import { h, toast, errorMessage, deleteButton } from "../ui";
import { icon } from "../icons";
import { backupState, type BackupState } from "../backup-status";
import { mountSettings, type SettingsPage } from "./settings-layout";
import { showMailSettings } from "./mail-settings";
import { showReminderSettings } from "./reminder-settings";
import { newDeviceButton } from "./freigabe";
import { usernameForManager } from "./konto-links";

async function showDevices(box: HTMLElement): Promise<void> {
  let devices: DeviceRecord[];
  try {
    devices = await listDevices();
  } catch (err) {
    box.replaceChildren(h("p", { class: "error" }, errorMessage(err)));
    return;
  }

  const removeDevice = async (d: DeviceRecord) => {
    const self = d.credential_id === session.getThisDevice();
    const text =
      `„${d.name}“ (seit ${formatDate(d.created)}) entfernen? Auf diesem Gerät öffnest du den Tresor danach nur noch mit dem Notfallcode.` +
      (self ? " Das ist das Gerät, das du gerade benutzt." : "") +
      " Den Passkey selbst kannst du danach in den Einstellungen des Geräts löschen.";
    if (!confirm(text)) return;
    try {
      await deleteDevice(d.id);
      toast("Gerät entfernt");
      await showDevices(box);
    } catch (err) {
      toast("Entfernen fehlgeschlagen: " + errorMessage(err));
    }
  };
  const deviceRow = (d: DeviceRecord) =>
    h(
      "li",
      {},
      h("span", {}, d.name + (d.credential_id === session.getThisDevice() ? " (dieses Gerät)" : "")),
      h("span", { class: "muted small device-since" }, "seit " + formatDate(d.created)),
      deleteButton(`Freischaltung für ${d.name} löschen`, () => void removeDevice(d))
    );
  box.replaceChildren(
    devices.length
      ? h("ul", { class: "device-list" }, devices.map(deviceRow))
      : h("p", { class: "muted small" }, "Noch kein Gerät per Passkey freigeschaltet."),
    newDeviceButton(devices, () => void showDevices(box))
  );
}

async function showAiSettings(box: HTMLElement): Promise<void> {
  // Show a removable error state if the stored key cannot be opened.
  let hasKey = false;
  let keyBroken = false;
  try {
    hasKey = !!(await getApiKey());
  } catch {
    keyBroken = true;
  }

  const keyInput = h("input", {
    type: "password", autocomplete: "off", "aria-label": "OpenAI-Key",
    placeholder: hasKey ? "Neuen Key einfügen, um ihn zu ersetzen" : "sk-…",
  });
  const saveKey = h("button", { type: "button", class: "primary" }, "Speichern");
  const removeKey = deleteButton("OpenAI-Key löschen");
  removeKey.hidden = !hasKey && !keyBroken;
  saveKey.addEventListener("click", async () => {
    const key = keyInput.value.trim();
    if (!key.startsWith("sk-")) {
      toast("Das sieht nicht wie ein OpenAI-Key aus (beginnt mit sk-).");
      return;
    }
    saveKey.disabled = true;
    try {
      await setApiKey(key);
      keyInput.value = "";
      toast("Key verschlossen gespeichert");
      await showAiSettings(box);
    } catch (err) {
      toast("Speichern fehlgeschlagen: " + errorMessage(err));
      saveKey.disabled = false;
    }
  });
  removeKey.addEventListener("click", async () => {
    if (!confirm("OpenAI-Key entfernen? Neue Briefe werden dann nicht mehr von der KI gelesen.")) return;
    try {
      await setApiKey(null);
      toast("Key entfernt");
      await showAiSettings(box);
    } catch (err) {
      toast("Entfernen fehlgeschlagen: " + errorMessage(err));
    }
  });

  box.replaceChildren(
    keyBroken
      ? h("p", { class: "small error" }, "Der gespeicherte Key lässt sich nicht öffnen. Bitte entfernen und neu eintragen.")
      : h("p", { class: "muted small" }, hasKey
        ? "API-Key hinterlegt und verschlüsselt."
        : "Kein API-Key hinterlegt. Hinterlege einen Key, damit die KI deine Briefe lesen kann."),
    keyInput,
    h("div", { class: "actions" }, saveKey, removeKey)
  );
}

/** The owner's own instructions for the AI: free text, saved by itself after a short pause. */
async function showAiNotes(box: HTMLElement): Promise<void> {
  let notes = "";
  try {
    notes = await getAiNotes();
  } catch {
    box.replaceChildren(h("h3", {}, "Eigene Anweisungen für die KI"),
      h("p", { class: "small error" }, "Die gespeicherten Anweisungen lassen sich nicht öffnen. Neu laden oder später erneut versuchen."));
    return;
  }
  const text = h("textarea", {
    rows: 8, maxlength: MAX_AI_NOTES, "aria-label": "Eigene Anweisungen für die KI",
    placeholder: "Zum Beispiel:\nMein aktueller Arbeitgeber heißt „…“.\nGehaltsabrechnungen heißen immer „Gehaltsabrechnung [Monat]/[Jahr]“.\nIn den Titel kommt das Abrechnungsjahr, nicht das Versanddatum.\nSteuererstattungen immer als Kopie in „Rückzahlungen“ ablegen.",
  }) as HTMLTextAreaElement;
  text.value = notes;
  const status = h("p", { class: "muted small" });
  const count = h("span", { class: "muted small char-count" });
  const showCount = () => (count.textContent = `${text.value.length}/${MAX_AI_NOTES}`);
  showCount();
  let saved = notes;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let saving: Promise<void> = Promise.resolve();
  const save = () => {
    clearTimeout(timer);
    timer = undefined;
    const value = text.value;
    if (value.trim() === saved.trim()) return;
    status.className = "muted small";
    status.textContent = "Wird gespeichert …";
    saving = saving.then(async () => {
      try {
        await setAiNotes(value, saved);
        saved = value;
        status.textContent = "Gespeichert. Gilt für alle Briefe, die die KI ab jetzt liest.";
      } catch (err) {
        status.className = "small error";
        status.textContent = "Nicht gespeichert: " + errorMessage(err);
      }
    });
  };
  text.addEventListener("input", () => {
    showCount();
    status.className = "muted small";
    status.textContent = "Ungespeichert …";
    clearTimeout(timer);
    timer = setTimeout(save, 1000);
  });
  text.addEventListener("blur", save);
  window.addEventListener("hashchange", save, { once: true });

  box.replaceChildren(
    h("h3", {}, "Eigene Anweisungen für die KI"),
    h("p", { class: "muted small" },
      "Wie die KI Briefe benennen und einordnen soll, in deinen Worten. Platzhalter in eckigen Klammern wie [Monat], [Jahr] oder [Straße] setzt sie selbst ein. " +
      "Die festen Regeln der App gehen immer vor: Codes und PINs kommen nie in den Titel. " +
      "Der Text geht mit jedem Brief an OpenAI, deshalb keine Passwörter o. Ä. hier eintragen."),
    text,
    h("div", { class: "field-foot" }, status, count)
  );
}

function recoverySettings(root: HTMLElement): HTMLElement {
  const codeInput = h("input", {
    type: "text", autocomplete: "off", autocapitalize: "characters", spellcheck: "false",
    class: "code-input", placeholder: "XXXX-XXXX-XXXX-XXXX-XXXX-XXXX", "aria-label": "Notfallcode",
  });
  const codeCheck = h("button", { type: "button", class: "secondary" }, "Prüfen");
  const codeResult = h("p", { class: "small", hidden: true });
  const runCheck = async () => {
    codeResult.hidden = false;
    codeResult.className = "small";
    const bad = invalidCodeChar(codeInput.value);
    const code = normalizeCode(codeInput.value);
    if (bad || !code) {
      codeResult.textContent = bad ? `„${bad}“ kommt im Notfallcode nicht vor.` : `Der Notfallcode hat ${CODE_LENGTH} Zeichen.`;
      codeResult.className = "small error";
      return;
    }
    codeCheck.disabled = true;
    codeResult.textContent = "Wird geprüft …";
    try {
      const vault = await getVault();
      const opened = await openWithCode(vault!.emergency, code, currentUserId());
      // same Schlüssel as the open one? (compared via the Stempel, the raw Schlüssel is not kept)
      const same = (await deriveStamp(opened)) === session.getStamp();
      opened.fill(0);
      if (!same) throw new Error();
      codeResult.textContent = "Stimmt. Mit diesem Notfallcode kommst du an deine Briefe.";
      codeResult.className = "small ok";
      codeInput.value = "";
    } catch {
      codeResult.textContent = "Stimmt nicht. Vergleich ihn Zeichen für Zeichen mit deinem Notfallcode.";
      codeResult.className = "small error";
    } finally {
      codeCheck.disabled = false;
    }
  };
  codeCheck.addEventListener("click", () => void runCheck());
  const codeNew = h("button", { type: "button", class: "secondary" }, "Neuen Notfallcode erzeugen");
  codeNew.addEventListener("click", () => {
    if (!confirm("Neuen Notfallcode erzeugen? Du musst ihn danach neu aufschreiben bzw. gravieren.")) return;
    void renderNewCode(root, () => renderSettings(root, "recovery"));
  });
  codeInput.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") void runCheck();
  });

  return h(
    "section", { class: "card form" },
    h("p", { class: "muted small" }, "Funktionsprüfung für den Notfallcode. Der Code wird nirgends gespeichert."),
    codeInput,
    h("div", { class: "actions" }, codeCheck, codeNew),
    codeResult
  );
}

const backupWhen = (iso: string) => {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "" : d.toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) + " Uhr";
};

const BACKUP_STATES: Record<BackupState, { label: string; tone: "ok" | "bad" | ""; note: string }> = {
  off: { label: "Aus", tone: "", note: "Nach dem Einschalten packt der Server jede Nacht alles ein und verschließt es so, dass nur dein Schlüssel es wieder öffnet." },
  foreign: { label: "Anderer Schlüssel", tone: "bad", note: "Neue Backups ließen sich nicht öffnen. Bitte neu einschalten." },
  waiting: { label: "Eingeschaltet", tone: "", note: "Das erste Backup läuft heute Nacht ab 03:00 Uhr." },
  ok: { label: "Aktiv", tone: "ok", note: "" },
  failed: { label: "Fehlgeschlagen", tone: "bad", note: "Der Wachhund meldet sich per Mail." },
  stale: { label: "Veraltet", tone: "bad", note: "Seit über einem Tag kein erfolgreiches Backup." },
};

function backupSettings(): HTMLElement {
  // The server locks the nightly box for a public key derived from the Schlüssel (web/src/backup.ts).
  // There is deliberately no off switch: it would let an intruder stop backups before deleting everything.
  const body = h("div", { class: "notfall-status" }, h("p", { class: "muted small" }, "Wird geprüft …"));
  const backupOn = h("button", { type: "button", class: "primary", hidden: true }, "Backup einschalten");
  const recipient = session.getBackupRecipient();
  const showBackup = async () => {
    const stored = (await getVault())?.backup_recipient ?? "";
    const status = stored && stored === recipient ? await getBackupStatus() : null;
    const state = backupState(stored, recipient, status);
    const info = BACKUP_STATES[state];
    backupOn.hidden = state !== "off" && state !== "foreign";
    backupOn.textContent = stored ? "Backup neu einschalten" : "Backup einschalten";

    const rows: [string, string | HTMLElement][] = [
      ["Status", h("span", { class: "backup-state " + info.tone },
        info.tone === "ok" ? icon("check", 16) : info.tone === "bad" ? icon("alert", 16) : null, info.label)],
    ];
    if (state !== "off" && state !== "foreign") {
      rows.push(["Letztes Backup", (status?.last_ok && backupWhen(status.last_ok)) || "noch keins"]);
      rows.push(["Zeitplan", "täglich ab 03:00 Uhr"]);
      if (status?.target) rows.push(["Speicherort", status.target]);
      if (status?.retention) rows.push(["Aufbewahrung", status.retention]);
      rows.push(["Öffnen mit", "Schlüssel oder Notfallcode"]);
    }
    body.replaceChildren(
      h("dl", { class: "notfall-facts" }, rows.map(([label, value]) => h("div", {}, h("dt", {}, label), h("dd", {}, value)))),
      ...(info.note ? [h("p", { class: info.tone === "bad" ? "small backup-note bad" : "muted small" }, info.note)] : [])
    );
  };
  backupOn.addEventListener("click", async () => {
    backupOn.disabled = true;
    try {
      const vault = await getVault();
      if (!vault || !recipient) throw new Error("Tresor nicht geladen.");
      await saveBackupRecipient(vault, recipient);
      toast("Backup eingeschaltet");
      await showBackup();
    } catch (err) {
      toast("Einschalten fehlgeschlagen: " + errorMessage(err));
    } finally {
      backupOn.disabled = false;
    }
  });
  void showBackup().catch((err) => {
    body.replaceChildren(h("p", { class: "error" }, "Backup-Stand nicht lesbar: " + errorMessage(err)));
  });

  return h("section", { class: "card form" }, body, h("div", { class: "actions" }, backupOn));
}

function accountSettings(): HTMLElement {
  const oldPw = h("input", { type: "password", autocomplete: "current-password" });
  const newPw = h("input", { type: "password", autocomplete: "new-password", minlength: 10 });
  const newPw2 = h("input", { type: "password", autocomplete: "new-password", minlength: 10 });
  const pwSave = h("button", { type: "submit", class: "secondary" }, "Passwort ändern");
  const pwResult = h("p", { class: "small", hidden: true });
  pwSave.addEventListener("click", async () => {
    pwResult.hidden = false;
    pwResult.className = "small error";
    if (newPw.value.length < 10) {
      pwResult.textContent = "Das neue Passwort braucht mindestens 10 Zeichen.";
      return;
    }
    if (newPw.value !== newPw2.value) {
      pwResult.textContent = "Die beiden neuen Passwörter sind nicht gleich.";
      return;
    }
    pwSave.disabled = true;
    pwResult.className = "small";
    pwResult.textContent = "Wird geändert …";
    try {
      await changePassword(oldPw.value, newPw.value);
      oldPw.value = newPw.value = newPw2.value = "";
      pwResult.className = "small ok";
      pwResult.textContent = "Geändert. Auf allen anderen Geräten musst du dich jetzt neu anmelden.";
    } catch (err) {
      const wrongOld = !!(err as { response?: { data?: { oldPassword?: unknown } } }).response?.data?.oldPassword;
      pwResult.className = "small error";
      pwResult.textContent = wrongOld ? "Das bisherige Passwort stimmt nicht." : "Ändern ging nicht: " + errorMessage(err);
    } finally {
      pwSave.disabled = false;
    }
  });

  // New login address: the link goes to the new address and only counts once confirmed there
  // with the password, so a typo changes nothing.
  const newMail = h("input", { type: "email", autocomplete: "email", maxlength: 200 });
  const mailSend = h("button", { type: "button", class: "secondary" }, "Bestätigungslink schicken");
  const mailResult = h("p", { class: "small", hidden: true });
  mailSend.addEventListener("click", async () => {
    const address = newMail.value.trim();
    mailResult.hidden = false;
    mailResult.className = "small error";
    if (!newMail.checkValidity() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      mailResult.textContent = "Bitte eine vollständige Mail-Adresse eingeben.";
      return;
    }
    if (address.toLowerCase() === String(pb.authStore.record?.email ?? "").toLowerCase()) {
      mailResult.textContent = "Das ist schon deine Anmeldeadresse.";
      return;
    }
    mailSend.disabled = true;
    try {
      await requestEmailChange(address);
      mailResult.className = "small ok";
      mailResult.textContent = `Link an ${address} verschickt (gilt 30 Minuten). Erst nach dem Klick darauf und deinem Passwort gilt die neue Adresse.`;
      newMail.value = "";
    } catch (err) {
      const taken = !!(err as { response?: { data?: { newEmail?: unknown } } }).response?.data?.newEmail;
      mailResult.textContent = taken ? "Diese Adresse lässt sich nicht verwenden." : "Ging nicht: " + errorMessage(err);
    } finally {
      mailSend.disabled = false;
    }
  });

  return h(
    "div", { class: "settings-panel" },
    h("p", { class: "muted" }, "Angemeldet als " + String(pb.authStore.record?.email ?? "")),
    h(
      "section",
      { class: "card form" },
      h("h3", {}, "Anmeldeadresse ändern"),
      h("label", {}, "Neue Adresse", newMail),
      h("div", { class: "actions" }, mailSend),
      mailResult
    ),
    // A real form with the login name: so Bitwarden notices the change and offers to update its entry.
    h(
      "form",
      { class: "card form", onsubmit: (ev: Event) => ev.preventDefault() },
      h("h3", {}, "Passwort ändern"),
      h("p", { class: "muted small" }, "Danach bist du auf allen anderen Geräten abgemeldet. So meldest du auch ein verlorenes Gerät überall ab."),
      usernameForManager(String(pb.authStore.record?.email ?? "")),
      h("label", {}, "Bisheriges Passwort", oldPw),
      h("label", {}, "Neues Passwort (mindestens 10 Zeichen)", newPw),
      h("label", {}, "Neues Passwort wiederholen", newPw2),
      h("div", { class: "actions" }, pwSave),
      pwResult
    )
  );
}

function loadingSettings(load: (box: HTMLElement) => Promise<void>): HTMLElement {
  const box = h("section", { class: "card form" }, h("p", { class: "muted" }, "Lade …"));
  void load(box);
  return box;
}

export function renderSettings(root: HTMLElement, page: Exclude<SettingsPage, "notfall">, openOnMobile = false): void {
  if (page === "mail" || page === "reminders") {
    const toggle = h("button", { type: "button", class: "secondary settings-toggle", disabled: true }, "Einschalten");
    const show = page === "mail" ? showMailSettings : showReminderSettings;
    mountSettings(root, page, loadingSettings((box) => show(box, toggle)), openOnMobile, toggle);
    return;
  }
  const renderers: Record<typeof page, () => HTMLElement> = {
    ai: () => h("div", { class: "settings-panel" }, loadingSettings(showAiSettings), loadingSettings(showAiNotes)),
    account: accountSettings,
    devices: () => loadingSettings(showDevices),
    backup: backupSettings,
    recovery: () => recoverySettings(root),
  };
  mountSettings(root, page, renderers[page](), openOnMobile);
}
