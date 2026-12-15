// Notfallmappe and Totmannschalter (ENTSCHEIDUNGEN.md, "Notfall").
// The Mappe is readable for the server: it mails it to the Vertrauenspersonen when the Tresor
// was not opened for 88 days and four questions went unanswered (server/tresor-totmann).

import { pb, getNotfall, saveNotfall, parseDate, type NotfallData, type NotfallChange, type Vertrauensperson } from "../api";
import { renderMailText } from "../notfall";
import defaultMail from "../../../server/tresor-notfall-mail.txt?raw";
import { takePendingEntry } from "../mappe";
import { entriesSection } from "./notfall-entries";
import { h, toast, errorMessage, setToggleButton, deleteButton } from "../ui";
import { mountSettings } from "./settings-layout";

const DAY = 86400000;
const MAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i; // same as pb_hooks/lib/notfall.js
const TABS = [
  { id: "overview", label: "Übersicht" },
  { id: "packet", label: "Mappe" },
  { id: "test", label: "Testmodus" },
] as const;
type NotfallTab = (typeof TABS)[number]["id"];

const when = (d: Date) => d.toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) + " Uhr";
const day = (d: Date) => d.toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" });
const mailTime = (d: Date) => {
  const options = { timeZone: "Europe/Berlin" };
  const date = d.toLocaleDateString("de-DE", { ...options, day: "2-digit", month: "2-digit", year: "numeric" });
  const time = d.toLocaleTimeString("de-DE", { ...options, hour: "2-digit", minute: "2-digit" });
  return `${date} um ${time} Uhr`;
};

function facts(rows: [string, string][]): HTMLElement {
  return h("dl", { class: "notfall-facts" }, rows.map(([label, value]) => h("div", {}, h("dt", {}, label), h("dd", {}, value))));
}

function cardHeading(title: string, detail: HTMLElement): HTMLElement {
  return h("div", { class: "notfall-heading" }, h("h3", {}, title), detail);
}

export async function renderNotfall(root: HTMLElement, initialTab: NotfallTab = "overview"): Promise<void> {
  const main = h("div", { class: "settings-panel" }, h("p", { class: "muted" }, "Lade …"));
  mountSettings(root, "notfall", main);

  let data: NotfallData;
  try {
    data = await getNotfall();
  } catch (err) {
    main.replaceChildren(h("p", { class: "error" }, errorMessage(err)));
    return;
  }
  let selected = initialTab;
  const reload = () => {
    if (main.isConnected) void renderNotfall(root, selected);
  };
  // One save after the other, each on the counter the previous one returned (Prüfrunde 3, A4): two quick
  // changes in this tab are never mistaken for a change on another device. A change given as a function is
  // made only when its turn comes, on the state the previous save returned (Prüfrunde 5: two quick
  // "Übernehmen" each built the whole list at the click, and the second one lost the first entry).
  let queue: Promise<unknown> = Promise.resolve();
  const send = (change: NotfallChange | ((now: NotfallData) => NotfallChange)): Promise<NotfallData> => {
    const next = queue.then(() => saveNotfall({ ...(typeof change === "function" ? change(data) : change), stand: data.stand }));
    queue = next.then((saved) => (data = saved), () => undefined);
    return next;
  };
  const save = async (change: NotfallChange, done: string, button: HTMLButtonElement, failure = "Speichern nicht möglich"): Promise<boolean> => {
    button.disabled = true;
    try {
      data = await send(change);
      toast(done);
      return true;
    } catch (err) {
      toast(failure + ": " + errorMessage(err));
      return false;
    } finally {
      button.disabled = false;
    }
  };

  // ---- Dead man's switch ----
  const status = h("div", { class: "notfall-status" });
  const showStatus = () => {
    const seen = parseDate(data.zuletzt_da);
    if (data.aktiv && seen) {
      status.replaceChildren(
        facts([
          ["Letztes Lebenszeichen", when(seen)],
          ["Erste Nachfrage bei Inaktivität", day(new Date(seen.getTime() + 60 * DAY))],
          ["Versand frühestens", day(new Date(seen.getTime() + 88 * DAY))],
        ]),
        h("p", { class: "muted small" },
          `Nachfragen werden an deine Anmeldeadresse versendet (${String(pb.authStore.record?.email ?? "")}).`,
          h("br"),
          "Erneutes Entsperren oder Speichern der Mappe setzt die Fristen zurück.")
      );
    } else {
      status.replaceChildren(h("p", { class: "muted small" },
        "Nach 60 Tagen ohne Lebenszeichen kommt die erste Nachfrage, dann drei weitere im Wochenabstand. Bleiben alle unbeantwortet, geht die Mappe frühestens nach 88 Tagen raus."));
    }
  };
  showStatus();
  const toggle = h("button", { type: "button", class: "secondary settings-toggle" });
  setToggleButton(toggle, data.aktiv);
  toggle.addEventListener("click", async () => {
    if (data.aktiv) {
      if (!confirm("Totmannschalter ausschalten? Dann bekommt im Notfall niemand die Mappe.")) return;
      if (await save({ aktiv: false, testmodus: false }, "Totmannschalter aus", toggle)) reload();
    } else {
      const missing = updateRequiredFields(true);
      if (missing) {
        missing.focus();
        return;
      }
      // The last name edit may still be saving when the button is clicked.
      const name = nameInput.value.trim();
      const change = name === data.name ? { aktiv: true } : { aktiv: true, name };
      if (await save(change, "Totmannschalter an", toggle)) reload();
    }
  });

  // Save the owner's name after a short pause and contact changes immediately.
  /** Saves quietly; the little line under the field says how it went. */
  const autosave = (note: HTMLElement, change: () => NotfallChange, delay: number) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      timer = undefined;
      note.className = "muted small";
      note.textContent = "Wird gespeichert …";
      try {
        data = await send(change());
        note.textContent = "Gespeichert";
        showStatus();
        showPreview();
        return true;
      } catch (err) {
        note.className = "small error";
        note.textContent = "Nicht gespeichert: " + errorMessage(err);
        return false;
      }
    };
    return {
      later: () => {
        clearTimeout(timer);
        note.className = "muted small";
        note.textContent = "Ungespeichert …";
        timer = setTimeout(() => void run(), delay);
      },
      now: () => {
        if (timer !== undefined) {
          clearTimeout(timer);
          void run();
        }
      },
      run,
    };
  };

  // ---- Name and contacts ----
  const nameInput = h("input", { type: "text", maxlength: 80, value: data.name, placeholder: "Vor- und Nachname" });
  const peopleNote = h("p", { class: "muted small" });
  const nameSave = autosave(peopleNote, () => ({ name: nameInput.value.trim() }), 800);
  nameInput.addEventListener("input", nameSave.later);
  nameInput.addEventListener("blur", nameSave.now);
  let personen: Vertrauensperson[] = data.personen.map((p) => ({ ...p }));
  const savePersonen = async (next: Vertrauensperson[]) => {
    const peopleSave = autosave(peopleNote, () => ({ personen: next, personen_vorher: personen }), 0);
    if (!(await peopleSave.run())) return false;
    personen = next;
    showPersonen();
    updateRequiredFields();
    return true;
  };
  const list = h("ul", { class: "device-list" });
  const count = h("span", { class: "muted small" });
  const showPersonen = () => {
    count.textContent = `${personen.length} von 5`;
    list.replaceChildren(
      ...(personen.length
        ? personen.map((p, i) =>
            h(
              "li",
              {},
              h("span", {}, `${p.name} (${p.mail})`),
              deleteButton(`Vertrauensperson ${p.name} entfernen`, () => {
                if (confirm(`${p.name} als Vertrauensperson entfernen?`)) void savePersonen(personen.filter((_, j) => j !== i));
              }, "Entfernen")
            )
          )
        : [h("li", { class: "muted small" }, "Noch niemand eingetragen.")])
    );
  };
  showPersonen();
  const pName = h("input", { type: "text", maxlength: 80, placeholder: "Name" });
  const pMail = h("input", { type: "email", maxlength: 200, placeholder: "Mail-Adresse" });
  const contactHint = h("p", { id: "contact-hint", class: "small error", hidden: true },
    "Trage eine Vertrauensperson ein und klicke auf „Hinzufügen“.");

  const field = (input: HTMLInputElement, title: string) =>
    h("label", { class: "contact-field" },
      h("span", {}, title, h("span", { class: "required-star", "aria-hidden": "true" }, " *")), input);
  const ownerField = field(nameInput, "Dein Name");
  const contactNameField = field(pName, "Name der Vertrauensperson");
  const contactMailField = field(pMail, "Mail-Adresse der Vertrauensperson");
  const pAdd = h("button", { type: "button", class: "secondary" }, "Hinzufügen");
  const addRow = h("div", { class: "actions" }, contactNameField, contactMailField, pAdd);
  // Problems with an entry show as a red frame on the field, not as a message.
  const duplicateNote = h("p", { class: "small error", hidden: true }, "Adresse bereits hinterlegt.");
  const fullNote = h("p", { class: "muted small", hidden: true }, "Maximale Anzahl an Vertrauenspersonen hinterlegt.");
  const markBad = (input: HTMLInputElement, bad: boolean) => {
    if (bad) input.dataset.bad = "1";
    else delete input.dataset.bad;
  };

  let showMissing = false;
  function updateRequiredFields(attempt = false): HTMLInputElement | undefined {
    const needsName = !nameInput.value.trim();
    const needsContact = personen.length === 0;
    showMissing = (attempt || showMissing) && (needsName || needsContact);
    contactHint.hidden = !(showMissing && needsContact);
    for (const input of [nameInput, pName, pMail]) {
      const missing = input === nameInput ? needsName : needsContact;
      input.required = missing;
      input.setAttribute("aria-invalid", String((showMissing && missing) || input.dataset.bad === "1"));
      if (input !== nameInput && !contactHint.hidden) input.setAttribute("aria-describedby", contactHint.id);
      else input.removeAttribute("aria-describedby");
    }
    const full = personen.length >= 5;
    addRow.hidden = full;
    fullNote.hidden = !full;
    return needsName ? nameInput : needsContact ? pName : undefined;
  }
  nameInput.addEventListener("input", () => updateRequiredFields());
  updateRequiredFields();
  for (const input of [pName, pMail]) {
    input.addEventListener("input", () => {
      markBad(input, false);
      if (input === pMail) duplicateNote.hidden = true;
      updateRequiredFields();
    });
  }
  pAdd.addEventListener("click", async () => {
    const name = pName.value.trim();
    const mail = pMail.value.trim();
    const duplicate = personen.some((p) => p.mail.toLowerCase() === mail.toLowerCase());
    markBad(pName, !name);
    markBad(pMail, !MAIL.test(mail) || duplicate);
    duplicateNote.hidden = !duplicate;
    updateRequiredFields();
    if (!name || !MAIL.test(mail) || duplicate || personen.length >= 5) {
      (name ? pMail : pName).focus();
      return;
    }
    pAdd.disabled = true;
    const saved = await savePersonen([...personen, { name, mail }]);
    pAdd.disabled = false;
    if (saved) pName.value = pMail.value = "";
  });

  // Save a pending name edit when leaving the settings page.
  window.addEventListener("hashchange", nameSave.now, { once: true });

  // ---- The owner's list (contracts, insurances, banks), appended to the mail ----
  const pending = takePendingEntry();
  const { list: entryList, addButton, suggestionsBox } = entriesSection({
    data: () => data,
    send,
    saved: () => {
      showStatus();
      showPreview();
    },
  }, pending);
  const listIntro = h("p", {}, "Die folgende Liste enthält Angaben zu laufenden Verträgen, Versicherungen und Banken.");

  // ---- Full mail text and preview ----
  // The suggestion has a gap for the old "Anweisungen" field (no longer shown in the app, kept for older data).
  const suggestedText = (anweisungen = data.anweisungen) => defaultMail.trimEnd()
    .replace("[Bisherige Anweisungen]", () => anweisungen.replace(/\n+$/, "") || "(Keine eigenen Anweisungen hinterlegt.)");
  const mailTemplate = () => data.mail_text ?? suggestedText();
  // standard subject, same as the server (server/tresor-totmann)
  const standardSubject = () => data.name ? "[Dein Name]: Notfallmappe für [Kontaktname]" : "Notfallmappe für [Kontaktname]";
  const mailSubject = () => data.mail_subject || standardSubject();
  const recipient = h("span");
  const recipientRow = h("p", { class: "muted notfall-recipient" }, "An: ", recipient);
  const subjectPreview = h("strong", { class: "notfall-subject" });
  const subjectRow = h("p", {}, "Betreff: ", subjectPreview);
  const preview = h("p", { class: "notfall-preview" });
  const mailBody = h("div", { class: "notfall-status" }, preview,
    h("section", { class: "notfall-status notfall-appendix" },
      cardHeading("Laufende Verträge", addButton), listIntro, entryList));
  const edit = h("button", { type: "button", class: "secondary", "aria-expanded": "false", "aria-controls": "notfall-mail-editor" , "aria-label": "Mailtext bearbeiten" }, "Bearbeiten");
  const subjectInput = h("input", { type: "text", maxlength: 200, "aria-describedby": "notfall-mail-fields" });
  const text = h("textarea", { rows: 10, maxlength: 30000, "aria-label": "Vollständiger Mailtext", "aria-describedby": "notfall-mail-fields notfall-mail-note" });
  const textSave = h("button", { type: "button", class: "primary" }, "Speichern");
  const cancel = h("button", { type: "button", class: "secondary" }, "Abbrechen");
  const restore = h("button", { type: "button", class: "secondary" }, "Vorschlag wiederherstellen");
  const editor = h(
    "div", { id: "notfall-mail-editor", class: "notfall-status", hidden: true },
    h("label", {}, "Betreff", subjectInput),
    text,
    h("p", { id: "notfall-mail-fields", class: "muted small" }, "Im Betreff und Mailtext setzt Vaulty [Kontaktname], [Dein Name] und [Zuletzt entsperrt] automatisch ein."),
    h("p", { id: "notfall-mail-note", class: "muted small" }, "Bitte keine Passwörter oder PINs eintragen. Der Server kann diesen Text für den Versand lesen."),
    h("div", { class: "actions" }, textSave, cancel, restore)
  );
  function showPreview(): void {
    const contact = data.personen[0];
    const person = contact?.name || "(Name der Vertrauensperson)";
    const seen = parseDate(data.zuletzt_da);
    const render = (template: string) => renderMailText(template, data.name || "(dein Name)", person, seen ? mailTime(seen) : "…");
    recipient.textContent = contact ? `${contact.name} (${contact.mail})` : "Noch keine Vertrauensperson";
    subjectPreview.textContent = render(mailSubject());
    preview.textContent = render(mailTemplate());
    listIntro.hidden = !data.eintraege.length;
  }
  const setEditing = (editing: boolean) => {
    editor.hidden = !editing;
    mailBody.hidden = editing;
    suggestionsBox.hidden = editing;
    subjectRow.hidden = editing;
    edit.hidden = editing;
    edit.setAttribute("aria-expanded", String(editing));
    (editing ? subjectInput : edit).focus();
  };
  let originalSubject = "";
  let originalText = "";
  edit.addEventListener("click", () => {
    originalSubject = subjectInput.value = mailSubject();
    originalText = text.value = mailTemplate();
    subjectInput.placeholder = standardSubject();
    setEditing(true);
  });
  cancel.addEventListener("click", () => setEditing(false));
  // Fills in the clean suggestion (without the old Anweisungen). Saving it stores "no own text" and clears the
  // old Anweisungen, so later improvements of the suggestion apply.
  restore.addEventListener("click", () => {
    subjectInput.value = standardSubject();
    text.value = suggestedText("");
    text.focus();
  });
  textSave.addEventListener("click", async () => {
    const value = text.value.replace(/\n+$/, "");
    const subject = subjectInput.value.trim();
    const change: NotfallChange = {};
    if (value === suggestedText("") && (data.mail_text !== null || data.anweisungen)) {
      change.mail_text = null;
      if (data.anweisungen) change.anweisungen = "";
    } else if (value !== originalText) change.mail_text = value === suggestedText() ? null : value;
    else if (data.mail_text !== null && value === suggestedText()) change.mail_text = null;
    if (subject !== originalSubject) change.mail_subject = subject === standardSubject() ? "" : subject;
    if (Object.keys(change).length === 0) return setEditing(false);
    cancel.disabled = restore.disabled = text.disabled = subjectInput.disabled = true;
    try {
      if (await save(change, "Mail gespeichert", textSave)) {
        showStatus();
        showPreview();
        setEditing(false);
      }
    } finally {
      cancel.disabled = restore.disabled = text.disabled = subjectInput.disabled = false;
    }
  });
  showPreview();

  // ---- Testmodus ----
  const testBis = parseDate(data.test_bis);
  const testMail = h("input", { type: "email", maxlength: 200, value: data.test_mail, readonly: data.testmodus, placeholder: "Mail-Adresse" });
  const testToggle = h("button", { type: "button", class: data.testmodus ? "secondary danger" : "secondary" }, data.testmodus ? "Testmodus beenden" : "Testmodus starten");
  testToggle.disabled = !data.aktiv;
  const testMailNote = h("p", { class: "small error", hidden: true }, "Das ist die Adresse einer Vertrauensperson. Nimm für den Test eine andere.");
  testMail.addEventListener("input", () => {
    testMail.removeAttribute("aria-invalid");
    testMailNote.hidden = true;
  });
  testToggle.addEventListener("click", async () => {
    if (data.testmodus) {
      if (await save({ testmodus: false }, "Testmodus beendet", testToggle, "Speichern nicht möglich")) reload();
      return;
    }
    const mail = testMail.value.trim();
    // Red frame around the field instead of a message (plus a line when the reason is not obvious).
    const trusted = personen.some((p) => p.mail.toLowerCase() === mail.toLowerCase());
    if (!MAIL.test(mail) || trusted) {
      testMail.setAttribute("aria-invalid", "true");
      testMailNote.hidden = !trusted;
      testMail.focus();
      return;
    }
    if (await save({ testmodus: true, test_mail: mail }, "Testmodus läuft", testToggle, "Speichern nicht möglich")) reload();
  });

  const tabs = TABS.map(({ id, label }) => h("button", {
    type: "button", class: "secondary", "aria-controls": "notfall-" + id,
    onclick: () => {
      selectTab(id);
      // keep the tab in the address, so Back from a letter (suggestion link "aus …") lands on it again
      const hash = id === "packet" ? "#/notfall/mappe" : "#/notfall";
      if (window.location.hash !== hash) history.replaceState(history.state, "", hash);
    },
  }, label));
  const overview = h(
    "div", { class: "settings-panel", id: "notfall-overview" },
    h(
      "section", { class: "card form" },
      cardHeading("Totmannschalter", toggle),
      status
    ),
    h(
      "section",
      { class: "card form" },
      cardHeading("Kontakte für die Notfallmappe", count),
      h("p", { class: "muted small" }, "Deine Vertrauenspersonen bekommen im Ernstfall einmalig eine Mail. Deinen Namen und die Kontakte speichert Vaulty automatisch."),
      ownerField,
      list,
      contactHint,
      addRow,
      duplicateNote,
      fullNote,
      peopleNote
    )
  );
  const packet = h(
    "section", { class: "card form", id: "notfall-packet" },
    cardHeading("Vorschau der Mail", edit),
    recipientRow,
    subjectRow,
    mailBody,
    editor,
    h(
      "div", { class: "notfall-list notfall-status" },
      h("p", { class: "muted small" },
        "Die Liste pflegst du selbst. Vaulty schlägt passende Einträge aus deinen Briefen vor, in die Liste kommt nur, was du übernimmst."),
      suggestionsBox
    )
  );
  const test = h(
    "section", { class: "card form", id: "notfall-test" },
    cardHeading("Testmodus", h("span", { class: data.testmodus ? "small ok" : "muted small" }, data.testmodus ? "Läuft" : "Aus")),
    facts([
      ["Erste Nachfrage", "Nach 1 Stunde"],
      ["Weitere Nachfragen", "Drei im Stundenabstand"],
      ["Versand der Notfallmappe", "Nach etwa 5 Stunden"],
      ["Testmodus endet automatisch", testBis ? when(testBis) : "Nach 24 Stunden"],
    ]),
    h("p", { class: "muted small" }, "Erneutes Entsperren setzt die Wartezeit zurück. Die Notfallmappe geht nur an die Test-Adresse."),
    data.aktiv ? null : h("p", { class: "muted small" }, "Für den Testmodus muss der Totmannschalter eingeschaltet sein."),
    h("label", { class: "contact-field" }, "Test-Adresse", testMail),
    testMailNote,
    h("div", { class: "actions" }, testToggle)
  );
  const panels = { overview, packet, test };
  function selectTab(tab: NotfallTab): void {
    selected = tab;
    for (const [index, { id }] of TABS.entries()) {
      tabs[index].setAttribute("aria-pressed", String(id === tab));
      panels[id].hidden = id !== tab;
    }
  }
  selectTab(initialTab);
  main.replaceChildren(h("div", { class: "actions notfall-tabs", role: "group", "aria-label": "Bereiche der Notfallmappe" }, tabs),
    overview, packet, test);
}
