import { icon } from "../icons";
import { deleteButton, h } from "../ui";

const MAX_TIMES = 5;

function dayLabel(day: number): string {
  if (day === 0) return "Am Tag der Frist";
  return day === 1 ? "1 Tag vorher" : `${day} Tage vorher`;
}

export function reminderDays(
  initialDays: number[], schedule: (operation: () => Promise<void>) => void, save: (days: number[]) => Promise<void>
) {
  let days = [...initialDays];
  let editing: { day: number | null } | undefined;
  const list = h("ul", { class: "reminder-day-list", "aria-label": "Zeitpunkte" });
  const add = h("button", {
    type: "button", class: "secondary", "aria-controls": "reminder-day-draft",
  }, icon("plus"), "Zeitpunkt hinzufügen");
  const input = h("input", {
    type: "text", inputmode: "numeric", autocomplete: "off", "aria-label": "Tage vor der Frist",
    "aria-describedby": "reminder-day-help",
  });
  const submit = h("button", { type: "submit", class: "secondary" });
  const cancel = h("button", {
    type: "button", class: "secondary reminder-day-cancel", "aria-label": "Abbrechen",
  }, icon("close"), h("span", {}, "Abbrechen"));
  const note = h("p", { id: "reminder-day-note", class: "small error", role: "status", hidden: true });
  const editor = h("form", { id: "reminder-day-draft", class: "reminder-day-form", hidden: true },
    h("div", { class: "reminder-day-edit-row" },
      h("label", { class: "contact-field reminder-day-field" }, input, h("span", {}, "Tage vorher")),
      h("div", { class: "reminder-day-edit-actions" }, submit, cancel)),
    h("p", { id: "reminder-day-help", class: "muted small" }, "0 steht für den Tag der Frist."),
    note);

  function showError(message = ""): void {
    note.textContent = message;
    note.hidden = !message;
    if (message) {
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-describedby", "reminder-day-help reminder-day-note");
    } else {
      input.removeAttribute("aria-invalid");
      input.setAttribute("aria-describedby", "reminder-day-help");
    }
  }

  function openEditor(day: number | null): void {
    if (submit.disabled) return;
    editing = { day };
    add.hidden = true;
    editor.hidden = false;
    input.value = day === null ? "" : String(day);
    submit.textContent = day === null ? "Hinzufügen" : "Speichern";
    showError();
    input.focus();
    input.select();
  }

  function focusDay(day: number | null): void {
    const pencil = day === null ? null : list.querySelector<HTMLButtonElement>(`[data-edit-day="${day}"]`);
    (pencil ?? add).focus();
  }

  function closeEditor(): void {
    editing = undefined;
    editor.hidden = true;
    add.hidden = days.length >= MAX_TIMES;
    showError();
  }

  function showDays(): void {
    list.replaceChildren(...days.map((day) => {
      const label = dayLabel(day);
      const edit = h("button", {
        type: "button", class: "icon-only", "aria-label": `${label} bearbeiten`, "data-edit-day": day,
        onclick: () => openEditor(day),
      }, icon("edit"));
      const deleteLabel = day === 0 ? "Zeitpunkt am Tag der Frist löschen" : `Zeitpunkt ${label} löschen`;
      const remove = deleteButton(deleteLabel, () => schedule(async () => {
        if (!days.includes(day)) return;
        const index = days.indexOf(day);
        const next = days.filter((value) => value !== day);
        await save(next);
        const restoreFocus = document.activeElement === remove || editing?.day === day;
        days = next;
        if (editing?.day === day) closeEditor();
        showDays();
        if (restoreFocus) focusDay(days[Math.min(index, days.length - 1)] ?? null);
      }));
      return h("li", { class: "reminder-day-row" },
        h("span", { class: "reminder-day-value" }, label),
        h("div", { class: "reminder-day-actions" }, edit, remove));
    }));
    add.hidden = !!editing || days.length >= MAX_TIMES;
  }

  add.addEventListener("click", () => openEditor(null));
  input.addEventListener("input", () => showError());
  cancel.addEventListener("click", () => {
    const day = editing?.day ?? null;
    closeEditor();
    focusDay(day);
  });
  editor.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !cancel.disabled) {
      event.stopPropagation();
      cancel.click();
    }
  });
  editor.addEventListener("submit", (event) => {
    event.preventDefault();
    const selection = editing;
    const text = input.value.trim();
    schedule(async () => {
      if (!selection || editing !== selection || input.value.trim() !== text) return;
      const previous = selection.day;
      const day = Number(text);
      if (!/^[0-9]+$/.test(text) || !Number.isSafeInteger(day)) {
        showError("Bitte eine ganze Zahl ab 0 eintragen.");
        return input.focus();
      }
      if (day !== previous && days.includes(day)) {
        showError("Diesen Zeitpunkt gibt es schon.");
        return input.focus();
      }
      if (previous === null && days.length >= MAX_TIMES) return;
      const next = previous === null ? [...days, day] : days.map((value) => value === previous ? day : value);
      submit.disabled = cancel.disabled = input.readOnly = true;
      try {
        if (day !== previous) await save(next);
        days = next;
        closeEditor();
        showDays();
        focusDay(day);
      } finally {
        submit.disabled = cancel.disabled = input.readOnly = false;
      }
    });
  });

  showDays();
  return {
    element: h("div", { class: "reminder-day-editor" }, list, add, editor),
    requireDay(): boolean {
      if (days.length) return true;
      openEditor(null);
      showError("Bitte einen Zeitpunkt für Fristerinnerungen hinzufügen.");
      return false;
    },
  };
}
