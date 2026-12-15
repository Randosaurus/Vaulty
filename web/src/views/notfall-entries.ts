// Notfallmappe: the owner's list of contracts, insurances and banks (since 08.12.2026, ENTSCHEIDUNGEN.md "Notfall").
// Entries are edited inline and save by themselves; new ones (by hand, from a letter or a suggestion) are added
// with a button. Suggestions from the letters only appear below the list: nothing goes in or out on its own.

import type { NotfallChange, NotfallData } from "../api";
import { AREAS, NUMBER_KINDS, isMasked, newEntryId, sortEntries, type Area, type Entry, type EntryNumber, type Suggestion } from "../notfall";
import { currentSuggestions, lockHidden, openHidden } from "../mappe";
import { icon } from "../icons";
import { h, errorMessage, toast } from "../ui";

const MAX_NUMBERS = 6;
const AREA_LABEL: Record<Area, string> = { contracts: "Vertrag", insurance: "Versicherung", bank: "Bank" };

export interface EntriesContext {
  data: () => NotfallData;
  /** one save after the other on the stored counter (views/notfall.ts); a function is made when its turn comes */
  send: (change: NotfallChange | ((now: NotfallData) => NotfallChange)) => Promise<NotfallData>;
  /** after every stored change: the mail preview follows */
  saved: () => void;
}

/** The list with `entry` added; an entry already in it (same id) is not added twice. */
const withEntry = (list: Entry[], entry: Entry) => (list.some((e) => e.id === entry.id) ? list : [...list, entry]);

const numbersText = (numbers: EntryNumber[]) => numbers.map((n) => `${n.art} ${n.wert}`).join(" · ");

export function entriesSection(ctx: EntriesContext, pending?: Entry): { list: HTMLElement; addButton: HTMLButtonElement; suggestionsBox: HTMLElement } {
  const list = h("div", { class: "mappe-entries" });
  const addButton = h("button", { type: "button", class: "secondary" }, icon("plus"), h("span", {}, "Eintrag"));
  const suggestionsBox = h("div", { class: "mappe-suggestions notfall-status" });
  let openId: string | undefined;
  let draftEditor: HTMLElement | undefined;
  /** Saves what the open entry still waits to save; set while an entry is being edited. */
  let flushOpen: (() => Promise<boolean>) | undefined;

  /** Before anything rebuilds the list: the open entry saves first and closes, so no edit is lost. */
  async function closeOpen(): Promise<boolean> {
    if (flushOpen && !(await flushOpen())) return false;
    flushOpen = undefined;
    openId = undefined;
    return true;
  }

  const entries = () => ctx.data().eintraege;

  /** One change of the list ("add this", "remove that"), applied to the list as it is when its turn comes. */
  async function store(change: (list: Entry[]) => Entry[]): Promise<boolean> {
    try {
      await ctx.send((now) => ({ eintraege: sortEntries(change(now.eintraege)) }));
      ctx.saved();
      return true;
    } catch (err) {
      toast("Speichern nicht möglich: " + errorMessage(err));
      return false;
    }
  }

  // ---- One entry: view row or inline editor ----

  function row(entry: Entry): HTMLElement {
    const masked = entry.nummern.some((n) => isMasked(n.wert));
    return h(
      "div", { class: "mappe-entry" },
      h(
        "div", { class: "mappe-entry-text" },
        h("strong", {}, entry.name),
        entry.nummern.length
          ? h("span", {}, numbersText(entry.nummern), masked ? h("span", { class: "mappe-tag" }, "Nummer unvollständig") : null)
          : h("span", { class: "muted" }, "Noch keine Nummer"),
        entry.notiz ? h("span", { class: "muted" }, entry.notiz) : null
      ),
      h("button", { type: "button", class: "icon-only", "aria-label": `${entry.name} bearbeiten`, onclick: async () => {
        if (!(await closeOpen())) return;
        openId = entry.id;
        draftEditor = undefined;
        render();
      } }, icon("edit"))
    );
  }

  /** The fields of an entry; `changed` runs on every edit, `value` reads the entry as it stands. */
  function fields(start: Entry, changed: () => void): { el: HTMLElement; value: () => Entry; name: HTMLInputElement } {
    const name = h("input", { type: "text", maxlength: 80, value: start.name, placeholder: "Firma oder Verein", "aria-label": "Name" });
    const area = h("select", { "aria-label": "Bereich" }, AREAS.map(([key]) => h("option", { value: key, selected: key === start.bereich }, AREA_LABEL[key])));
    const note = h("input", { type: "text", maxlength: 200, value: start.notiz, placeholder: "Notiz, z. B. Hausrat, kündigen im Kundenportal", "aria-label": "Notiz" });
    const numberRows = h("div", { class: "mappe-number-rows" });
    const addNumber = h("button", { type: "button", class: "secondary" }, icon("plus"), h("span", {}, "Nummer"));
    const showAdd = () => { addNumber.hidden = numberRows.children.length >= MAX_NUMBERS; };
    const numberRow = (n: EntryNumber) => {
      const kind = h("select", { "aria-label": "Art der Nummer" }, NUMBER_KINDS.map((k) => h("option", { value: k, selected: k === n.art }, k)));
      const value = h("input", { type: "text", maxlength: 40, value: n.wert, placeholder: "Nummer", "aria-label": "Nummer" });
      const rowEl = h("div", { class: "mappe-number-row" }, kind, value,
        h("button", { type: "button", class: "icon-only", "aria-label": "Nummer entfernen", onclick: () => {
          rowEl.remove();
          showAdd();
          changed();
        } }, icon("close")));
      kind.addEventListener("change", changed);
      value.addEventListener("input", changed);
      return rowEl;
    };
    numberRows.append(...start.nummern.map(numberRow));
    addNumber.addEventListener("click", () => {
      const fresh = numberRow({ art: start.bereich === "insurance" ? "Versicherungsnr." : start.bereich === "bank" ? "Kundennr." : "Kundennr.", wert: "" });
      numberRows.append(fresh);
      showAdd();
      fresh.querySelector("input")?.focus();
    });
    showAdd();
    name.addEventListener("input", () => {
      name.removeAttribute("aria-invalid");
      changed();
    });
    area.addEventListener("change", changed);
    note.addEventListener("input", changed);
    const value = (): Entry => ({
      id: start.id,
      bereich: area.value as Area,
      name: name.value.trim(),
      nummern: [...numberRows.children].map((r) => ({
        art: (r.querySelector("select") as HTMLSelectElement).value,
        wert: (r.querySelector("input") as HTMLInputElement).value.trim(),
      })).filter((n) => n.wert),
      notiz: note.value.trim(),
    });
    const el = h(
      "div", { class: "mappe-fields" },
      h("label", { class: "contact-field" }, "Name", name),
      h("label", { class: "contact-field" }, "Bereich", area),
      h("div", { class: "contact-field" }, h("span", {}, "Nummern"), numberRows, h("div", {}, addNumber)),
      h("label", { class: "contact-field" }, "Notiz", note),
      h("p", { class: "muted small" }, "Bitte keine Passwörter, PINs oder Bankverbindungen eintragen. Der Server kann diese Liste für den Versand lesen.")
    );
    return { el, value, name };
  }

  /** An existing entry: saves by itself after a short pause. */
  function editor(entry: Entry): HTMLElement {
    const status = h("p", { class: "muted small", role: "status" });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let saving: Promise<boolean> = Promise.resolve(true);
    const run = async (): Promise<boolean> => {
      timer = undefined;
      const next = form.value();
      if (!next.name) {
        form.name.setAttribute("aria-invalid", "true");
        status.className = "small error";
        status.textContent = "Der Eintrag braucht einen Namen.";
        return false;
      }
      status.className = "muted small";
      status.textContent = "Wird gespeichert …";
      try {
        await ctx.send((now) => ({ eintraege: sortEntries(now.eintraege.map((e) => e.id === entry.id ? next : e)) }));
        ctx.saved();
        status.textContent = "Gespeichert";
        void refreshSuggestions();
        return true;
      } catch (err) {
        status.className = "small error";
        status.textContent = "Nicht gespeichert: " + errorMessage(err);
        return false;
      }
    };
    const form = fields(entry, () => {
      clearTimeout(timer);
      status.className = "muted small";
      status.textContent = "Ungespeichert …";
      timer = setTimeout(() => { saving = run(); }, 800);
    });
    flushOpen = async () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        saving = run();
      }
      return saving;
    };
    const done = h("button", { type: "button", class: "secondary" }, "Fertig");
    done.addEventListener("click", async () => {
      if (!(await closeOpen())) return;
      render();
    });
    const remove = h("button", { type: "button", class: "secondary danger" }, icon("trash"), h("span", {}, "Löschen"));
    remove.addEventListener("click", async () => {
      if (!confirm(`„${entry.name}“ aus der Notfallmappe löschen?`)) return;
      clearTimeout(timer);
      timer = undefined;
      if (!(await store((list) => list.filter((e) => e.id !== entry.id)))) return;
      flushOpen = undefined;
      openId = undefined;
      render();
      void refreshSuggestions();
    });
    return h("div", { class: "mappe-entry editing" }, form.el, status, h("div", { class: "actions" }, remove, done));
  }

  /** A new entry (by hand, from a letter): added only with the button. */
  function newEditor(start: Entry): HTMLElement {
    const form = fields(start, () => undefined);
    const add = h("button", { type: "button", class: "secondary" }, "Hinzufügen");
    const cancel = h("button", { type: "button", class: "secondary" }, "Abbrechen");
    cancel.addEventListener("click", () => {
      draftEditor = undefined;
      render();
    });
    add.addEventListener("click", async () => {
      const next = form.value();
      if (!next.name) {
        form.name.setAttribute("aria-invalid", "true");
        form.name.focus();
        return;
      }
      add.disabled = true;
      const ok = await store((list) => withEntry(list, next));
      add.disabled = false;
      if (!ok) return;
      toast("Eintrag hinzugefügt");
      draftEditor = undefined;
      render();
      void refreshSuggestions();
    });
    const el = h("div", { class: "mappe-entry editing" }, h("strong", {}, "Neuer Eintrag"), form.el, h("div", { class: "actions" }, cancel, add));
    setTimeout(() => {
      el.scrollIntoView({ block: "center" });
      form.name.focus();
    });
    return el;
  }

  function render(): void {
    const sorted = sortEntries(entries());
    const blocks: HTMLElement[] = [];
    if (draftEditor) blocks.push(draftEditor);
    for (const [key, heading] of AREAS) {
      const inArea = sorted.filter((e) => e.bereich === key);
      if (!inArea.length) continue;
      blocks.push(h("p", { class: "mappe-area" }, heading));
      for (const entry of inArea) blocks.push(entry.id === openId ? editor(entry) : row(entry));
    }
    if (!sorted.length && !draftEditor) blocks.push(h("p", { class: "muted" }, "Noch keine Einträge. Lege sie über „Eintrag“ an, am Brief über „In Notfallmappe“ oder übernimm unten einen Vorschlag."));
    list.replaceChildren(...blocks);
  }

  addButton.addEventListener("click", async () => {
    if (!(await closeOpen())) return;
    draftEditor = newEditor({ id: newEntryId(), bereich: "contracts", name: "", nummern: [{ art: "Kundennr.", wert: "" }], notiz: "" });
    render();
  });

  // ---- Suggestions from the letters ----

  let hidden: Set<string> | undefined;
  async function hide(key: string): Promise<void> {
    hidden ??= await openHidden(ctx.data().ausgeblendet);
    hidden.add(key);
    try {
      await ctx.send({ ausgeblendet: await lockHidden(hidden) });
    } catch (err) {
      hidden.delete(key);
      toast("Ausblenden ging nicht: " + errorMessage(err));
    }
    void refreshSuggestions();
  }

  function suggestionRow(s: Suggestion): HTMLElement {
    const source = h("a", { href: `#/doc/${s.letterId}` }, `„${s.letterTitle || "Brief"}“`);
    if (s.kind === "ended") {
      const removeEntry = h("button", { type: "button", class: "secondary" }, "Entfernen");
      removeEntry.addEventListener("click", async () => {
        if (!confirm(`„${s.entry.name}“ aus der Notfallmappe löschen?`)) return;
        removeEntry.disabled = true;
        if (!(await closeOpen())) return;
        if (await store((list) => list.filter((e) => e.id !== s.entry.id))) render();
        void refreshSuggestions();
      });
      return h(
        "div", { class: "mappe-entry" },
        h("div", { class: "mappe-entry-text" }, h("strong", {}, s.entry.name), h("span", { class: "muted" }, "Laut ", source, " beendet. Eintrag entfernen?")),
        h("div", { class: "actions" }, removeEntry, h("button", { type: "button", class: "secondary", onclick: () => void hide(s.key) }, "Behalten"))
      );
    }
    const take = h("button", { type: "button", class: "secondary" }, "Übernehmen");
    take.addEventListener("click", async () => {
      take.disabled = true;
      if (!(await closeOpen())) {
        take.disabled = false;
        return;
      }
      if (await store((list) => withEntry(list, s.entry))) {
        toast("Eintrag übernommen");
        render();
      }
      void refreshSuggestions();
    });
    return h(
      "div", { class: "mappe-entry" },
      h(
        "div", { class: "mappe-entry-text" },
        h("strong", {}, s.entry.name, h("span", { class: "muted" }, ` · ${AREA_LABEL[s.entry.bereich]}`)),
        s.entry.nummern.length ? h("span", {}, numbersText(s.entry.nummern)) : null,
        h("span", { class: "muted" }, "aus ", source)
      ),
      h("div", { class: "actions" }, take, h("button", { type: "button", class: "secondary", onclick: () => void hide(s.key) }, "Ausblenden"))
    );
  }

  let refreshing = 0;
  async function refreshSuggestions(): Promise<void> {
    const run = ++refreshing;
    try {
      hidden ??= await openHidden(ctx.data().ausgeblendet);
      const found = await currentSuggestions(entries(), hidden);
      if (run !== refreshing) return;
      suggestionsBox.replaceChildren(
        h("h3", {}, "Vorschläge aus deinen Briefen"),
        ...(found.length ? found.map(suggestionRow) : [h("p", { class: "muted small" }, "Keine neuen Vorschläge.")])
      );
    } catch (err) {
      if (run !== refreshing) return;
      suggestionsBox.replaceChildren(h("h3", {}, "Vorschläge aus deinen Briefen"), h("p", { class: "small error" }, "Vorschläge gerade nicht verfügbar: " + errorMessage(err)));
    }
  }

  if (pending) draftEditor = newEditor(pending);
  render();
  suggestionsBox.append(h("h3", {}, "Vorschläge aus deinen Briefen"), h("p", { class: "muted small" }, "Lade …"));
  void refreshSuggestions();
  return { list, addButton, suggestionsBox };
}
