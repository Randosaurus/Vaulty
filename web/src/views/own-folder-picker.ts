// "Eigene Ordner" field: closed it is one line like a dropdown ("Umzug 2026, Steuer 2026 ▾"),
// open it is a list of ticks plus "+ Neuer Ordner …". Used on the letter page (saves at once)
// and in "Bearbeiten" (saved with the form).

import { createOwnFolder, type OwnFolder } from "../own-folders";
import { icon } from "../icons";
import { h, toast, errorMessage } from "../ui";

export interface OwnFolderPicker {
  el: HTMLElement;
  /** Ticked folder ids. */
  value(): string[];
}

/** The one folder a tick put the letter into (add) or took it out of (remove). */
export type OwnFolderStep = { add: string; remove?: undefined } | { add?: undefined; remove: string };

/**
 * onChange: called after every tick with the new list and that one tick. Returns false to undo the tick (e.g.
 * saving failed), or the list as it was saved (another device may have changed it meanwhile) to show that one.
 */
export function ownFolderPicker(
  folders: OwnFolder[],
  selected: string[],
  onChange?: (ids: string[], step: OwnFolderStep) => Promise<boolean | string[]>,
  label = "Eigene Ordner",
): OwnFolderPicker {
  let list = [...folders];
  // Folders this list does not know (not loaded right now, or deleted) stay assigned: a save from here
  // must never drop them silently (Prüfrunde 3, A11). Only known ones are shown and can be unticked.
  let ids = [...selected];
  const text = h("span", { class: "own-picker-text" });
  const summary = h("summary", { class: "own-picker-summary", "aria-label": label }, text, icon("chevron", 16));
  const options = h("div", { class: "own-picker-list" });
  const box = h("details", { class: "own-picker" }, summary, options);

  const showText = () => {
    const names = list.filter((f) => ids.includes(f.id)).map((f) => f.name);
    text.textContent = names.length ? names.join(", ") : "Keiner";
    text.title = text.textContent;
  };

  const change = async (next: string[], step: OwnFolderStep, input?: HTMLInputElement) => {
    const before = ids;
    ids = next;
    showText();
    if (!onChange) return;
    options.querySelectorAll("input").forEach((i) => (i.disabled = true));
    try {
      const saved = await onChange(ids, step);
      if (!saved) throw null;
      if (Array.isArray(saved)) {
        ids = [...saved];
        showText();
        options.querySelectorAll("input").forEach((i) => (i.checked = ids.includes(i.value)));
      }
    } catch {
      ids = before;
      showText();
      if (input) input.checked = ids.includes(input.value);
    } finally {
      options.querySelectorAll("input").forEach((i) => (i.disabled = false));
    }
  };

  const drawOptions = () => {
    const add = h("button", { type: "button", class: "own-picker-add" }, icon("plus", 16), h("span", {}, "Neuer Ordner …"));
    add.addEventListener("click", async () => {
      const name = prompt("Name des neuen Ordners (z. B. „Gehalt 2026“):");
      if (name === null) return;
      try {
        const folder = await createOwnFolder(name);
        list = [...list, folder].sort((a, b) => a.name.localeCompare(b.name, "de", { numeric: true }));
        drawOptions();
        await change([...ids, folder.id], { add: folder.id });
        drawOptions();
      } catch (err) {
        toast(errorMessage(err));
      }
    });
    options.replaceChildren(
      ...list.map((f) => {
        const input = h("input", { type: "checkbox", value: f.id, checked: ids.includes(f.id) });
        input.addEventListener("change", () =>
          void change(input.checked ? [...ids, f.id] : ids.filter((x) => x !== f.id), input.checked ? { add: f.id } : { remove: f.id }, input));
        return h("label", { class: "check own-picker-item" }, input, h("span", {}, f.name));
      }),
      add
    );
  };

  // Closes like a dropdown when clicking elsewhere. The listener goes with the page: it would otherwise keep the
  // whole old letter page (with its text) alive after leaving it (Prüfrunde 5).
  const outside = (ev: MouseEvent) => {
    if (!box.isConnected) { stop(); return; }
    if (box.open && ev.target instanceof Node && !box.contains(ev.target)) box.open = false;
  };
  const stop = () => {
    document.removeEventListener("click", outside);
    window.removeEventListener("hashchange", stop);
  };
  document.addEventListener("click", outside);
  window.addEventListener("hashchange", stop);

  showText();
  drawOptions();
  return { el: box, value: () => [...ids] };
}
