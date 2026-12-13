import { FOLDERS, ConflictError, type Fact } from "../api";
import { getLetter, saveLetter, isTrashed, type Letter } from "../letters";
import { icon } from "../icons";
import { h, mountOpen, toast, errorMessage } from "../ui";
import { loadOwnFolders } from "../own-folders";
import { renderOriginal } from "./detail";
import { ownFolderPicker } from "./own-folder-picker";

const toInput = (v: string) => (v ? v.slice(0, 10) : "");
const fromInput = (v: string) => (v ? `${v} 12:00:00.000Z` : "");

export async function renderEdit(root: HTMLElement, id: string): Promise<void> {
  const back = `#/doc/${id}`;
  const topbar = h(
    "header",
    { class: "topbar" },
    h("a", { class: "back", href: back, "aria-label": "Zurück" }, icon("back"), h("span", {}, "Zurück")),
    h("h1", { class: "page-title" }, "Bearbeiten")
  );

  let letter: Letter;
  try {
    letter = await getLetter(id);
    if (letter.broken || isTrashed(letter)) throw new Error("Dieser Brief kann nicht bearbeitet werden.");
    if (letter.metaBroken) throw new Error("Die Angaben dieses Briefs lassen sich nicht öffnen. „Neu lesen“ legt sie neu an.");
  } catch (err) {
    mountOpen(root, topbar, h("main", { class: "content" }, h("p", { class: "error" }, errorMessage(err))));
    return;
  }
  const doc = { ...letter.meta, title: letter.pub.title, deadline: letter.pub.deadline };
  const ownFolders = await loadOwnFolders().catch(() => []);
  // Ticks count with "Speichern" (a new folder itself is created at once).
  const ownPicker = ownFolderPicker(ownFolders, doc.own_folders);

  const title = h("input", { type: "text", value: doc.title, maxlength: 300 });
  const sender = h("input", { type: "text", value: doc.sender, maxlength: 300 });
  const docDate = h("input", { type: "date", value: toInput(doc.doc_date) });
  const folder = h("select", {}, FOLDERS.map((f) => h("option", { value: f.key, selected: doc.folder === f.key }, f.label)));
  const deadline = h("input", { type: "date", value: toInput(doc.deadline) });
  const kind = h(
    "select",
    {},
    h("option", { value: "", selected: !doc.deadline_kind }, "Frist"),
    h("option", { value: "pay", selected: doc.deadline_kind === "pay" }, "Zahlen bis"),
    h("option", { value: "valid", selected: doc.deadline_kind === "valid" }, "Gültig bis"),
    h("option", { value: "cancel", selected: doc.deadline_kind === "cancel" }, "Kündigen bis")
  );
  const summary = h("textarea", { rows: 3, maxlength: 2000 });
  summary.value = doc.summary;
  const hasCodes = h("input", { type: "checkbox", checked: doc.has_codes });
  const contractEnded = h("input", { type: "checkbox", checked: doc.contract_ended === true, "aria-describedby": "contract-ended-hint" });
  const keywords = h("input", { type: "text", value: doc.keywords, maxlength: 1000 });
  const fullText = h("textarea", { rows: 8 });
  fullText.value = doc.full_text;

  const factsBox = h("div", { class: "facts-edit" });
  const addFact = (f: Fact) => {
    const label = h("input", { type: "text", value: f.label, placeholder: "Bezeichnung", "aria-label": "Bezeichnung" });
    const value = h("input", { type: "text", value: f.value, placeholder: "Wert", "aria-label": "Wert", class: "mono", autocomplete: "off", spellcheck: "false" });
    const row = h("div", { class: "fact-edit" }, label, value);
    row.append(h("button", { type: "button", class: "icon-only", "aria-label": "Entfernen", onclick: () => row.remove() }, icon("close")));
    factsBox.append(row);
  };
  (doc.facts ?? []).forEach(addFact);

  const save = h("button", { type: "submit", class: "primary" }, "Speichern");
  const form = h(
    "form",
    { class: "card form" },
    h("label", {}, "Titel", title),
    h("label", {}, "Absender", sender),
    h("div", { class: "row2" }, h("label", {}, "Datum des Briefs", docDate), h("label", {}, "Ordner", folder)),
    h("div", { class: "field" }, h("span", { class: "field-label" }, "Eigene Ordner"), ownPicker.el),
    h("div", { class: "row2" }, h("label", {}, "Frist", deadline), h("label", {}, "Art der Frist", kind)),
    h(
      "div",
      {},
      h("label", { class: "check" }, contractEnded, h("span", {}, "Vertrag beendet")),
      h("p", { id: "contract-ended-hint", class: "muted small" }, "Die Notfallmappe blendet den Vertrag aus, wenn die Nummer unter „Wichtige Angaben“ eindeutig zugeordnet werden kann.")
    ),
    h("label", {}, "Zusammenfassung", summary),
    h(
      "fieldset",
      {},
      h("legend", {}, "Wichtige Angaben"),
      factsBox,
      h("button", { type: "button", class: "secondary", onclick: () => addFact({ label: "", value: "" }) }, icon("plus"), h("span", {}, "Angabe hinzufügen"))
    ),
    h("label", { class: "check" }, hasCodes, h("span", {}, "Enthält Codes (Schlüssel-Symbol)")),
    h("label", {}, "Stichwörter für die Suche (mit Komma getrennt)", keywords),
    h("details", {}, h("summary", {}, "Erkannter Text"), fullText),
    h("div", { class: "actions" }, save, h("a", { class: "secondary", href: back }, "Abbrechen"))
  );

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    save.disabled = true;
    const facts: Fact[] = [];
    factsBox.querySelectorAll(".fact-edit").forEach((row) => {
      const [l, v] = Array.from(row.querySelectorAll("input"));
      if (v.value.trim()) facts.push({ label: l.value.trim() || "Angabe", value: v.value.trim() });
    });
    try {
      await saveLetter(
        letter,
        { title: title.value.trim() || "Neuer Brief", deadline: fromInput(deadline.value) },
        {
        ...letter.meta,
        sender: sender.value.trim(),
        doc_date: fromInput(docDate.value),
        folder: folder.value,
        // another folder chosen here = chosen by hand: "Neu lesen" keeps it from now on
        folder_manual: letter.meta.folder_manual || folder.value !== letter.meta.folder,
        own_folders: ownPicker.value(),
        deadline_kind: (deadline.value ? kind.value : "") as typeof letter.meta.deadline_kind,
        summary: summary.value.trim(),
        facts,
        has_codes: hasCodes.checked,
        contract_ended: contractEnded.checked,
        keywords: keywords.value.trim(),
        full_text: fullText.value,
        // saved by hand = checked: an unclear deadline is settled (entered, or left empty on purpose)
        deadline_unclear: "",
        },
        // edited by hand: the AI must not overwrite it later on its own ("Neu lesen" still can)
        { ai_status: "done", ai_error: "" }
      );
      toast("Gespeichert");
      window.location.hash = back;
    } catch (err) {
      if (err instanceof ConflictError) {
        conflict.hidden = false;
        conflict.scrollIntoView({ block: "center" });
      } else {
        toast("Speichern fehlgeschlagen: " + errorMessage(err));
      }
      save.disabled = false;
    }
  });

  // Saving on top of a newer state would silently undo that change (Prüfbericht 03, N1).
  const conflict = h(
    "div",
    { class: "notice error-box", hidden: true },
    h("span", {}, "Dieser Brief wurde inzwischen woanders geändert (anderes Gerät oder die KI). Deine Eingaben stehen noch hier. Neu laden zeigt den aktuellen Stand."),
    h("button", { type: "button", class: "secondary", onclick: () => void renderEdit(root, id) }, icon("refresh"), h("span", {}, "Neu laden"))
  );

  // PC: the original stays on the left like on the letter page, the form takes the place of the
  // AI details. Phone: only the form (the original would just be a long scroll below it).
  const original = h("section", { class: "original" });
  void renderOriginal(original, letter, false);
  mountOpen(root, topbar, h("main", { class: "detail edit-detail" }, h("div", { class: "info" }, conflict, form), original));
}
