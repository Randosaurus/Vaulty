import { confirmLogout, FOLDERS, folderLabel, formatDate, formatDay, deadlineText, daysUntil, ConflictError } from "../api";
import { listLetters, isTrashed, isConfidential, restoreFromTrash, deleteForever, saveLetter, moveToTrash, type Letter } from "../letters";
import { loadOwnFolders, cachedOwnFolders, createOwnFolder, renameOwnFolder, pinOwnFolder, deleteOwnFolder, withFolder, withoutFolder, type OwnFolder } from "../own-folders";
import { MAX_NAME } from "../own-folders-pure";
import { groupLetters, type SortMode } from "../sorting";
import { matches } from "../letter";
import { NoAiKeyError } from "../ai";
import { unread as notReadYet } from "../read-letter";
import type { AskResult } from "../ask";
import { icon } from "../icons";
import { h, mountOpen, toast, errorMessage, brandLogo } from "../ui";
import * as session from "../session";
import { setBrowseOrder, clearBrowseOrder } from "../browse";

const RECENT_LIMIT = 10;

let activeFolder = "all";
let searchTerm = "";
let showAllLetters = false;
let trashBusy = false;
let refreshVisibleHome: (() => void) | undefined;
// "Frag den Safe": the last question and its answer, kept while the search text stays the same.
type AskState = { question: string; status: "loading" | "done" | "error"; result?: AskResult; error?: string; noKey?: boolean };
let ask: AskState | null = null;
let askRun = 0;
let showVisibleHome: (() => void) | undefined;
const dropAsk = () => { ask = null; askRun++; };
// Mehrfachauswahl: ids of the ticked letters while "Auswählen" is on.
let selecting = false;
const selected = new Set<string>();
const stopSelecting = () => { selecting = false; selected.clear(); document.body.classList.remove("selecting"); };
session.onLock(() => { refreshVisibleHome = undefined; showVisibleHome = undefined; dropAsk(); stopSelecting(); searchTerm = ""; });

// Remembered on this device only (not secret): sort order and whether "Eigene Ordner" is open.
const SORT_KEY = "vaulty.sort";
const OWN_OPEN_KEY = "vaulty.ownFoldersOpen";
const sortMode = (): SortMode => (localStorage.getItem(SORT_KEY) === "alpha" ? "alpha" : "date");
const ownOpen = () => localStorage.getItem(OWN_OPEN_KEY) !== "0";
const OWN = "own:";
const FIXED = "fixed:"; // in the Mehrfachauswahl: the target is a fixed folder, not an own one

/** Asks for a folder name and creates it; returns it, or null if cancelled or refused. */
async function askNewFolder(): Promise<OwnFolder | null> {
  const name = prompt("Name des neuen Ordners (z. B. „Gehalt 2026“):");
  if (name === null) return null;
  try {
    return await createOwnFolder(name);
  } catch (err) {
    toast(errorMessage(err));
    return null;
  }
}

export function refreshHome(): void {
  refreshVisibleHome?.();
}

// The "Aktenschrank": folder list on the left (menu on phones), overview on the right.
export function renderHome(root: HTMLElement, onLogout: () => void): void {
  const countEls: Record<string, HTMLElement> = {};
  const folderEls: Record<string, HTMLElement> = {};

  const openFolder = (key: string) => {
    activeFolder = key;
    stopSelecting();
    searchTerm = "";
    dropAsk();
    showAllLetters = false;
    document.body.classList.remove("menu-open");
    renderHome(root, onLogout);
    window.scrollTo(0, 0);
  };
  const folderButton = (key: string, label: string, iconName: string) => {
    const count = h("span", { class: "count" }, "");
    countEls[key] = count;
    const button = h("button", { type: "button", class: "folder" + (activeFolder === key ? " active" : ""), onclick: () => openFolder(key) },
      icon(iconName), h("span", { class: "folder-name", title: label }, label), count);
    folderEls[key] = button;
    return button;
  };

  // "Eigene Ordner": one line when closed (phones are short), the folders when open.
  const ownSection = h("div", { class: "own-folders" });
  const renderOwnSection = () => {
    const folders = cachedOwnFolders();
    const open = ownOpen();
    const toggle = h("button", { type: "button", class: "folder own-toggle" + (open ? " open" : ""), "aria-expanded": String(open) },
      icon("chevron"), h("span", {}, "Eigene Ordner"));
    toggle.addEventListener("click", () => {
      localStorage.setItem(OWN_OPEN_KEY, open ? "0" : "1");
      renderOwnSection();
      updateCounts();
    });
    for (const key of Object.keys(folderEls)) if (key.startsWith(OWN)) { delete folderEls[key]; delete countEls[key]; }
    const add = h("button", { type: "button", class: "folder subtle" }, icon("plus"), h("span", {}, "Neuer Ordner"));
    add.addEventListener("click", async () => {
      const folder = await askNewFolder();
      if (folder) openFolder(OWN + folder.id);
    });
    // closed means closed: also the folder that is open right now stays hidden (the list title names it)
    ownSection.replaceChildren(toggle, ...(open ? [...folders.map((f) => folderButton(OWN + f.id, f.name, f.pinned ? "pin-filled" : "folder")), add] : []));
  };

  const sidebar = h(
    "nav",
    { class: "sidebar", "aria-label": "Ordner" },
    folderButton("all", "Alle", "all"),
    folderButton("codes", "Mit Codes", "key"),
    h("hr"),
    FOLDERS.map((f) => folderButton(f.key, f.label, f.icon)),
    h("hr"),
    ownSection,
    h("hr"),
    folderButton("trash", "Papierkorb", "trash"),
    h("a", { class: "folder subtle", href: "#/settings" }, icon("settings"), h("span", {}, "Einstellungen")),
    h(
      "button",
      {
        type: "button",
        class: "folder subtle",
        onclick: () => confirmLogout(onLogout),
      },
      icon("logout"),
      h("span", {}, "Abmelden")
    )
  );

  const menuButton = h("button", { type: "button", class: "icon-only menu-btn", "aria-label": "Ordner anzeigen" }, icon("menu", 22));
  menuButton.addEventListener("click", () => document.body.classList.toggle("menu-open"));

  const searchInput = h("input", { type: "search", placeholder: "Suchen oder fragen …", "aria-label": "Suche oder Frage", enterkeyhint: "search", value: searchTerm });
  const clearSearch = h("button", { type: "button", class: "search-clear", "aria-label": "Suche beenden", hidden: !searchTerm }, icon("close", 16));

  // Enter or this button asks the AI; typing alone only searches on this device.
  const askButton = h("button", { type: "button", class: "secondary ask-btn", title: "Frage an die KI stellen (Enter)", "aria-label": "Vaulty fragen" },
    icon("sparkles"), h("span", {}, "Vaulty fragen"));
  const topbar = h(
    "header",
    { class: "topbar home-topbar" },
    h("div", { class: "home-topbar-start" },
      h("button", { type: "button", class: "brand", "aria-label": "Vaulty Startseite", onclick: () => openFolder("all") },
        ...brandLogo()),
      menuButton),
    h("div", { class: "search-area" }, h("label", { class: "search" }, icon("search"), searchInput, clearSearch), askButton),
    h("a", { class: "primary add-btn", href: "#/add", "aria-label": "Brief hinzufügen" }, icon("plus"), h("span", {}, "Hinzufügen"))
  );

  const askBox = h("section", { class: "ask-box", hidden: true, "aria-live": "polite" });
  const unclear = h("section", { class: "unclear", hidden: true });
  const due = h("section", { class: "due" });
  const restoreAll = h("button", { type: "button", class: "secondary trash-all restore-all", disabled: trashBusy }, icon("refresh"), h("span", {}, "Alle wiederherstellen"));
  const emptyTrash = h("button", { type: "button", class: "secondary danger trash-all", disabled: trashBusy }, icon("trash"), h("span", {}, "Papierkorb leeren"));
  const trashBar = h("div", { class: "actions trash-bar", hidden: true }, restoreAll, emptyTrash);
  const emptyMessage = h("p", { class: "muted home-empty", hidden: true });
  const more = h("button", { type: "button", class: "link-btn home-more", "aria-controls": "home-letter-list", hidden: true }, "Alle Briefe anzeigen");
  const listHeading = h("h2", {});
  const sortDate = h("button", { type: "button" }, "Datum");
  const sortAlpha = h("button", { type: "button" }, "A–Z");
  const sortBox = h("div", { class: "seg", role: "group", "aria-label": "Sortieren" }, sortDate, sortAlpha);
  const selectButton = h("button", { type: "button", class: "secondary small-btn select-btn" }, "Auswählen");
  // own folder: pencil next to the name; delete as a button below (PC) or a bin next to the pencil (phone)
  const renameButton = h("button", { type: "button", class: "icon-only title-btn", title: "Ordner umbenennen", "aria-label": "Ordner umbenennen" }, icon("edit", 18));
  const removeIcon = h("button", { type: "button", class: "secondary small-btn danger title-del", "aria-label": "Ordner löschen", hidden: true }, icon("trash", 16), h("span", {}, "Löschen"));
  // pin: the folder stands at the top of "Eigene Ordner" (outline = not pinned, filled = pinned)
  const pinButton = h("button", { type: "button", class: "icon-only title-btn" });
  const showPin = (pinned: boolean) => {
    const label = pinned ? "Nicht mehr oben anheften" : "Oben anheften";
    pinButton.replaceChildren(icon(pinned ? "pin-filled" : "pin", 18));
    pinButton.title = label;
    pinButton.setAttribute("aria-label", label);
    pinButton.setAttribute("aria-pressed", String(pinned));
  };
  const titleTools = h("span", { class: "title-tools", hidden: true }, renameButton, pinButton);
  const removeButton = h("button", { type: "button", class: "secondary small-btn danger" }, icon("trash", 16), h("span", {}, "Ordner löschen"));
  const folderTools = h("div", { class: "list-tools folder-tools" }, removeButton);
  const listTools = h("div", { class: "list-tools" }, sortBox, selectButton);
  const listHead = h("div", { class: "list-head" }, h("div", { class: "list-title" }, listHeading, titleTools, removeIcon), folderTools, listTools);
  const list = h("div", { id: "home-letter-list", class: "doc-list" }, h("p", { class: "muted" }, "Lade …"));
  // Mehrfachauswahl: bar at the bottom while "Auswählen" is on
  const selectCount = h("span", { class: "select-count" });
  const moveSelect = h("select", { "aria-label": "In einen Ordner verschieben" });
  const trashSelected = h("button", { type: "button", class: "secondary danger sel-trash" }, icon("trash", 16), h("span", {}, "Papierkorb"));
  const restoreSelected = h("button", { type: "button", class: "secondary sel-restore" }, icon("refresh", 16), h("span", {}, "Wiederherstellen"));
  const doneSelecting = h("button", { type: "button", class: "secondary sel-done" }, "Fertig");
  const selectBar = h("div", { class: "select-bar", hidden: true }, selectCount, moveSelect, restoreSelected, trashSelected, doneSelecting);
  const main = h("main", { class: "content" }, askBox, unclear, due,
    h("section", { class: "home-list" }, listHead, trashBar, list, emptyMessage, more), selectBar);
  // Opened from the list: the letter page can step through it. Opened from anywhere else: no arrows.
  main.addEventListener("click", (e) => {
    const link = e.target instanceof Element ? e.target.closest('a[href^="#/doc/"]') : null;
    if (!link) return;
    if (list.contains(link)) setBrowseOrder(listOrder);
    else clearBrowseOrder();
  });

  const backdrop = h("div", { class: "backdrop", onclick: () => document.body.classList.remove("menu-open") });
  mountOpen(root, topbar, h("div", { class: "layout" }, sidebar, main), backdrop);

  let all: Letter[] = []; // not in the Papierkorb
  let trash: Letter[] = [];

  let shownLetters: Letter[] = []; // what the list shows now (for "Alle auswählen" and the bar)
  // Folder chosen in the bar, carried out with "Fertig": the id of an own folder (the letter is put in
  // as well) or FIXED + key of a fixed folder (the letter moves there, it has exactly one).
  let moveTarget = "";
  let grouped = false;
  let listOrder: string[] = []; // the letters as the list shows them, top to bottom (for previous/next)
  const drawList = (items: Letter[]) => {
    shownLetters = items;
    listOrder = (grouped ? groupLetters(items, sortMode(), letterView).flatMap((g) => g.items) : items).map((l) => l.record.id);
    renderList(list, items, {
      group: grouped ? sortMode() : null,
      selecting,
      onToggle: (id) => {
        if (selected.has(id)) selected.delete(id);
        else selected.add(id);
        syncSelectBar();
      },
    });
    syncSelectBar();
  };
  const showFolderLetters = (items: Letter[], message: string, group = false) => {
    grouped = group;
    sortBox.hidden = !group;
    list.hidden = items.length === 0;
    emptyMessage.hidden = items.length !== 0;
    emptyMessage.textContent = message;
    drawList(items);
  };
  const syncSortButtons = () => {
    sortDate.classList.toggle("active", sortMode() === "date");
    sortAlpha.classList.toggle("active", sortMode() === "alpha");
    sortDate.setAttribute("aria-pressed", String(sortMode() === "date"));
    sortAlpha.setAttribute("aria-pressed", String(sortMode() === "alpha"));
  };
  syncSortButtons();
  const setSort = (mode: SortMode) => {
    localStorage.setItem(SORT_KEY, mode);
    syncSortButtons();
    drawList(shownLetters);
  };
  sortDate.addEventListener("click", () => setSort("date"));
  sortAlpha.addEventListener("click", () => setSort("alpha"));

  function syncSelectBar(): void {
    selectBar.hidden = !selecting;
    document.body.classList.toggle("selecting", selecting);
    if (!selecting) {
      selectButton.textContent = "Auswählen";
      return;
    }
    // ticked letters that are no longer listed (other folder, search) do not count
    const visible = new Set(shownLetters.map((l) => l.record.id));
    for (const id of [...selected]) if (!visible.has(id)) selected.delete(id);
    const allPicked = shownLetters.length > 0 && shownLetters.every((l) => selected.has(l.record.id));
    selectButton.textContent = allPicked ? "Alle abwählen" : "Alle auswählen";
    selectCount.textContent = selected.size === 1 ? "1 ausgewählt" : `${selected.size} ausgewählt`;
    const folders = cachedOwnFolders().filter((f) => OWN + f.id !== activeFolder);
    const fixed = FOLDERS.filter((f) => f.key !== activeFolder);
    if (!folders.some((f) => f.id === moveTarget) && !fixed.some((f) => FIXED + f.key === moveTarget)) moveTarget = "";
    moveSelect.replaceChildren(
      h("option", { value: "" }, "Verschieben …"),
      ...folders.map((f) => h("option", { value: f.id }, f.name)),
      h("option", { value: "+" }, "+ Neuer Ordner …"),
      h("hr", {}), // a line between the own folders and the fixed ones
      ...fixed.map((f) => h("option", { value: FIXED + f.key }, f.label))
    );
    moveSelect.value = moveTarget;
    moveSelect.disabled = trashSelected.disabled = restoreSelected.disabled = selected.size === 0;
    // Papierkorb: restore or delete for good instead of moving
    const inTrash = activeFolder === "trash";
    restoreSelected.hidden = !inTrash;
    if (inTrash) {
      trashSelected.replaceChildren(icon("trash", 16), h("span", {}, "Löschen"));
      trashSelected.title = "Endgültig löschen";
      return;
    }
    // inside an own folder this only takes the letters out of it; they stay in their fixed folders
    const inOwn = activeFolder.startsWith(OWN);
    trashSelected.replaceChildren(icon("trash", 16), h("span", {}, inOwn ? "Entfernen" : "Papierkorb"));
    trashSelected.title = inOwn ? "Aus diesem Ordner nehmen (der Brief bleibt in seinem festen Ordner)" : "In den Papierkorb legen";
  }
  selectButton.addEventListener("click", () => {
    if (!selecting) {
      selecting = true;
      selected.clear();
      moveTarget = "";
    } else if (shownLetters.every((l) => selected.has(l.record.id))) {
      selected.clear();
    } else {
      for (const l of shownLetters) selected.add(l.record.id);
    }
    drawList(shownLetters);
  });
  // "Fertig" carries out the chosen "In Ordner legen" (nothing moves before), then ends the selection.
  doneSelecting.addEventListener("click", async () => {
    const target = moveTarget;
    moveTarget = "";
    if (!target || !selected.size) {
      stopSelecting();
      drawList(shownLetters);
      return;
    }
    const briefe = (n: number) => (n === 1 ? "1 Brief" : `${n} Briefe`);
    // Fixed once for the whole run: opening another folder meanwhile must not change it (Prüfrunde 5).
    const fromTrash = activeFolder === "trash";
    if (target.startsWith(FIXED)) {
      // A fixed folder: the letter moves (it leaves its old one). Chosen by hand, so "Neu lesen" keeps it.
      const key = target.slice(FIXED.length);
      const label = folderLabel(key);
      let there = 0;
      await forSelected(async (l) => {
        const open = fromTrash ? await restoreFromTrash(l) : l;
        if (open.meta.folder === key) {
          if (!fromTrash) there++; // out of the Papierkorb it counts as moved: it is back in that folder
          return;
        }
        await saveLetter(open, open.pub, { ...open.meta, folder: key, folder_manual: true });
      }, (n) => {
        const moved = n - there;
        const back = fromTrash ? "wiederhergestellt und " : "";
        if (!moved) return (there === 1 ? "Der Brief lag" : "Die Briefe lagen") + ` schon in „${label}“`;
        return `${briefe(moved)} ${back}nach „${label}“ verschoben` + (there ? `, ${there} ${there === 1 ? "lag" : "lagen"} schon dort` : "");
      });
      return;
    }
    const name = cachedOwnFolders().find((f) => f.id === target)?.name ?? "";
    if (fromTrash) {
      // from the Papierkorb: back out of it and straight into the folder
      await forSelected(async (l) => {
        const back = await restoreFromTrash(l);
        await saveLetter(back, back.pub, { ...back.meta, own_folders: withFolder(back.meta.own_folders, target) });
      }, (n) => `${n === 1 ? "1 Brief" : n + " Briefe"} wiederhergestellt und in „${name}“ gelegt`);
      return;
    }
    // Letters already in the folder stay untouched and are named separately in the message.
    let already = 0;
    await forSelected(async (l) => {
      if (l.meta.own_folders.includes(target)) return void already++;
      await saveLetter(l, l.pub, { ...l.meta, own_folders: withFolder(l.meta.own_folders, target) });
    }, (n) => {
      const moved = n - already;
      if (!moved) return already === 1 ? `Der Brief lag schon in „${name}“` : `Die Briefe lagen schon in „${name}“`;
      return `${briefe(moved)} in „${name}“ gelegt` + (already ? `, ${already} ${already === 1 ? "lag" : "lagen"} schon darin` : "");
    });
  });

  /** Runs an action on every ticked letter, one after another; letters changed meanwhile are skipped. */
  const forSelected = async (action: (l: Letter) => Promise<unknown>, doneText: (n: number) => string) => {
    // Bottom to top as the list shows them (sorted and grouped): the Papierkorb shows the last one
    // put in at the top, so letters thrown away together keep the order they had here.
    const shownOrder = grouped ? groupLetters(shownLetters, sortMode(), letterView).flatMap((g) => g.items) : shownLetters;
    const batch = shownOrder.filter((l) => selected.has(l.record.id) && (!l.broken || activeFolder === "trash")).reverse();
    if (!batch.length) return;
    const key = session.getDataKey();
    let ok = 0;
    moveSelect.disabled = trashSelected.disabled = true;
    for (const l of batch) {
      if (!session.isUnlocked() || session.getDataKey() !== key) return;
      try {
        await action(l);
        ok++;
      } catch {
        // changed elsewhere or not reachable: stays as it was
      }
    }
    toast(ok === batch.length ? doneText(ok) : `${ok} von ${batch.length} geschafft. Die übrigen wurden inzwischen geändert, bitte nochmal versuchen.`);
    stopSelecting();
    refreshHome();
  };
  moveSelect.addEventListener("change", async () => {
    if (moveSelect.value === "+") {
      const folder = await askNewFolder();
      if (folder) {
        renderOwnSection();
        updateCounts();
        moveTarget = folder.id;
      }
      syncSelectBar();
      return;
    }
    moveTarget = moveSelect.value; // carried out with "Fertig"
  });
  restoreSelected.addEventListener("click", () =>
    void forSelected((l) => restoreFromTrash(l), (k) => (k === 1 ? "1 Brief wiederhergestellt" : `${k} Briefe wiederhergestellt`)));
  trashSelected.addEventListener("click", () => {
    const n = selected.size;
    if (activeFolder === "trash") {
      if (!confirm(n === 1 ? "Den ausgewählten Brief endgültig löschen? Das lässt sich nicht rückgängig machen." : `Die ${n} ausgewählten Briefe endgültig löschen? Das lässt sich nicht rückgängig machen.`)) return;
      void forSelected((l) => deleteForever(l), (k) => (k === 1 ? "1 Brief endgültig gelöscht" : `${k} Briefe endgültig gelöscht`));
      return;
    }
    const own = activeOwn();
    if (own) {
      if (!confirm(n === 1 ? `Den Brief aus „${own.name}“ nehmen? Er bleibt in seinem festen Ordner.` : `Die ${n} Briefe aus „${own.name}“ nehmen? Sie bleiben in ihren festen Ordnern.`)) return;
      void forSelected((l) => saveLetter(l, l.pub, { ...l.meta, own_folders: withoutFolder(l.meta.own_folders, own.id) }), (k) => (k === 1 ? `1 Brief aus „${own.name}“ genommen` : `${k} Briefe aus „${own.name}“ genommen`));
      return;
    }
    if (!confirm(n === 1 ? "Den ausgewählten Brief in den Papierkorb legen?" : `Die ${n} ausgewählten Briefe in den Papierkorb legen?`)) return;
    void forSelected((l) => moveToTrash(l), (k) => (k === 1 ? "1 Brief in den Papierkorb gelegt" : `${k} Briefe in den Papierkorb gelegt`));
  });

  const activeOwn = (): OwnFolder | null => cachedOwnFolders().find((f) => OWN + f.id === activeFolder) ?? null;
  // The pencil turns the name into a text field; leaving it or Enter saves, Escape keeps the old name.
  renameButton.addEventListener("click", () => {
    const folder = activeOwn();
    if (!folder || !listHeading.isConnected) return;
    const input = h("input", { type: "text", class: "title-input", value: folder.name, maxlength: String(MAX_NAME), "aria-label": "Name des Ordners", enterkeyhint: "done" }) as HTMLInputElement;
    listHeading.replaceWith(input);
    titleTools.hidden = true;
    input.focus();
    input.select();
    let finished = false;
    const finish = async (save: boolean) => {
      if (finished) return;
      finished = true;
      const name = input.value.trim();
      input.replaceWith(listHeading);
      if (save && name && name !== folder.name) {
        try {
          await renameOwnFolder(folder.id, name);
          renderOwnSection();
          updateCounts(); // the new folder lines need their numbers again
        } catch (err) {
          toast(errorMessage(err));
        }
      }
      show();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); void finish(true); }
      else if (e.key === "Escape") { e.preventDefault(); void finish(false); }
    });
    input.addEventListener("blur", () => void finish(true));
  });
  let pinning = false;
  pinButton.addEventListener("click", async () => {
    const folder = activeOwn();
    if (!folder || pinning) return;
    pinning = true;
    pinButton.disabled = true;
    try {
      await pinOwnFolder(folder.id, !folder.pinned);
      toast(folder.pinned ? "Nicht mehr oben angeheftet" : "Oben angeheftet");
      renderOwnSection();
      updateCounts();
      show();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      pinning = false;
      pinButton.disabled = false;
    }
  });
  const removeFolder = async () => {
    const folder = activeOwn();
    if (!folder) return;
    if (!confirm(`Ordner „${folder.name}“ löschen? Die Briefe darin bleiben erhalten und liegen weiter in ihren festen Ordnern.`)) return;
    try {
      await deleteOwnFolder(folder.id);
      toast("Ordner gelöscht");
      openFolder("all");
    } catch (err) {
      toast(errorMessage(err));
    }
  };
  removeButton.addEventListener("click", removeFolder);
  removeIcon.addEventListener("click", removeFolder);
  const show = () => {
    clearSearch.hidden = !searchTerm;
    const asking = !!searchTerm && ask?.question === searchTerm;
    askBox.hidden = !asking;
    // A search always covers all folders, so "Alle" is the one marked meanwhile.
    for (const [key, el] of Object.entries(folderEls)) el.classList.toggle("active", searchTerm ? key === "all" : key === activeFolder);
    if (asking) renderAsk(askBox, ask!, all, startAsk);
    trashBar.hidden = true;
    emptyMessage.hidden = true;
    list.hidden = false;
    listHead.hidden = false;
    folderTools.hidden = titleTools.hidden = removeIcon.hidden = true;
    sortBox.hidden = true;
    selectButton.hidden = false;
    // in the Papierkorb "Auswählen" sits in one row with its two buttons, elsewhere next to the sorting
    const inTrash = !searchTerm && activeFolder === "trash";
    if (inTrash && selectButton.parentElement !== trashBar) trashBar.append(selectButton);
    if (!inTrash && selectButton.parentElement !== listTools) listTools.append(selectButton);
    selectButton.classList.toggle("small-btn", !inTrash);
    selectButton.classList.toggle("push-right", inTrash);
    more.hidden = true;
    if (searchTerm) {
      due.hidden = true;
      unclear.hidden = true;
      // Search runs on this device: the server cannot read the letters.
      const result = asking && ask!.status === "done" ? ask!.result! : null;
      const shown = result ? (result.sources.length ? result.sources : result.checked) : [];
      if (shown.length) {
        const byId = new Map(all.map((l) => [l.record.id, l]));
        listHeading.textContent = result!.sources.length ? "Passende Briefe" : "Gelesene Briefe";
        grouped = false; // in the order the AI gave (best first)
        drawList(shown.map((id) => byId.get(id)).filter((l): l is Letter => !!l));
        return;
      }
      const hits = all.filter((l) => matches(l.pub, l.meta, searchTerm));
      if (asking && !hits.length) {
        // A question rarely matches word for word: the answer box stands alone.
        listHead.hidden = list.hidden = true;
        return;
      }
      listHeading.textContent = hits.length === 1 ? "1 Treffer" : `${hits.length} Treffer`;
      showFolderLetters(hits, "Nichts gefunden.", true);
      return;
    }
    due.hidden = activeFolder !== "all";
    renderUnclear(unclear, activeFolder === "all" ? all : []);
    if (activeFolder === "trash") {
      listHeading.textContent = "Papierkorb";
      trashBar.hidden = !trash.length;
      selectButton.hidden = !trash.length;
      showFolderLetters(trash, "Der Papierkorb ist leer.");
      return;
    }
    if (activeFolder === "all") {
      if (all.length <= RECENT_LIMIT) showAllLetters = false;
      listHeading.textContent = showAllLetters ? "Alle Briefe" : "Zuletzt hinzugefügt";
      more.hidden = all.length <= RECENT_LIMIT;
      more.textContent = showAllLetters ? "Weniger anzeigen" : "Alle Briefe anzeigen";
      more.setAttribute("aria-expanded", String(showAllLetters));
      // "Zuletzt hinzugefügt" keeps the filing order; the full list follows the chosen sorting
      showFolderLetters(showAllLetters ? all : all.slice(0, RECENT_LIMIT), "Hier liegen noch keine Briefe.", showAllLetters);
      return;
    }
    if (activeFolder.startsWith(OWN)) {
      const folder = activeOwn();
      if (!folder) {
        activeFolder = "all"; // deleted meanwhile (e.g. on another device)
        return show();
      }
      listHeading.textContent = folder.name;
      showPin(!!folder.pinned);
      folderTools.hidden = titleTools.hidden = removeIcon.hidden = false;
      showFolderLetters(all.filter((d) => d.meta.own_folders.includes(folder.id)), "Hier liegen noch keine Briefe.", true);
      return;
    }
    const withCodes = activeFolder === "codes";
    listHeading.textContent = withCodes ? "Mit Codes" : folderLabel(activeFolder);
    const shown = withCodes ? all.filter((d) => d.meta.has_codes) : all.filter((d) => d.meta.folder === activeFolder);
    showFolderLetters(shown, withCodes ? "Keine Briefe mit Codes." : "Hier liegen noch keine Briefe.", true);
  };

  more.addEventListener("click", () => {
    showAllLetters = !showAllLetters;
    show();
  });
  let timer: number | undefined;
  searchInput.addEventListener("input", () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!main.isConnected) return;
      searchTerm = searchInput.value.trim();
      if (ask && ask.question !== searchTerm) dropAsk();
      show();
    }, 200);
  });
  // Enter (or "Safe fragen") asks the AI; typing alone only searches on this device.
  function startAsk(): void {
    const question = searchInput.value.trim();
    if (!question || (ask?.question === question && ask.status === "loading")) return;
    window.clearTimeout(timer);
    searchTerm = question;
    ask = { question, status: "loading" };
    const run = ++askRun;
    searchInput.blur();
    show();
    // The letters as they are now, not as this page loaded them: a lock or blacking out set on another device
    // meanwhile counts (Prüfrunde 8). Unchanged letters come from the cache; if loading fails, nothing is asked.
    void import("../ask").then(async ({ askSafe }) => askSafe(question, (await listLetters()).filter((d) => !isTrashed(d)))).then((result) => {
      if (run === askRun) ask = { question, status: "done", result };
    }).catch((err) => {
      if (run === askRun) ask = { question, status: "error", error: errorMessage(err), noKey: err instanceof NoAiKeyError };
    }).finally(() => {
      if (run === askRun) showVisibleHome?.();
    });
  }
  searchInput.addEventListener("keydown", (ev) => {
    if (ev.key !== "Enter" || ev.isComposing) return;
    ev.preventDefault();
    startAsk();
  });
  askButton.addEventListener("click", () => {
    if (searchInput.value.trim()) startAsk();
    else searchInput.focus();
  });
  clearSearch.addEventListener("click", (ev) => {
    ev.preventDefault();
    window.clearTimeout(timer);
    searchInput.value = "";
    searchTerm = "";
    dropAsk();
    show();
  });

  const syncTrashButtons = () => { emptyTrash.disabled = restoreAll.disabled = trashBusy; };
  const runTrashAction = async (action: "restore" | "empty") => {
    if (trashBusy || !trash.length) return;
    const batch = trash;
    const n = batch.length;
    if (action === "empty" && !confirm(n === 1 ? "Den Brief im Papierkorb endgültig löschen? Das lässt sich nicht rückgängig machen." : `Alle ${n} Briefe im Papierkorb endgültig löschen? Das lässt sich nicht rückgängig machen.`)) return;
    const key = session.getDataKey();
    const stillOpen = () => session.isUnlocked() && session.getDataKey() === key;
    trashBusy = true;
    syncTrashButtons();
    try {
      let restored = 0;
      for (const letter of batch) {
        if (!stillOpen()) return;
        if (action === "empty") {
          await deleteForever(letter);
        } else {
          try {
            await restoreFromTrash(letter);
            restored++;
          } catch {
            // A changed or unavailable letter stays for a retry after the list reloads.
          }
        }
      }
      if (!stillOpen()) return;
      if (action === "empty") toast("Papierkorb geleert");
      else if (restored === 0) toast("Wiederherstellen fehlgeschlagen. Bitte versuche es erneut.");
      else if (restored !== n) toast(`${restored} von ${n} Briefen wiederhergestellt.`);
      else toast(n === 1 ? "Brief wiederhergestellt" : `${n} Briefe wiederhergestellt`);
    } catch (err) {
      if (stillOpen()) toast("Leeren fehlgeschlagen: " + errorMessage(err));
    } finally {
      trashBusy = false;
      refreshHome();
    }
  };
  restoreAll.addEventListener("click", () => void runTrashAction("restore"));
  emptyTrash.addEventListener("click", () => void runTrashAction("empty"));

  let counts: Record<string, number> = {};
  function updateCounts(): void {
    for (const [key, el] of Object.entries(countEls)) el.textContent = String(counts[key] ?? 0);
  }

  let generation = 0;
  const load = async () => {
    const current = ++generation;
    try {
      const [everything] = await Promise.all([listLetters(), loadOwnFolders().catch(() => [])]);
      if (!main.isConnected || current !== generation) return;
      renderOwnSection();
      all = everything.filter((d) => !isTrashed(d));
      trash = everything.filter(isTrashed).sort((a, b) => b.record.trashed.localeCompare(a.record.trashed));
      counts = { all: all.length, codes: all.filter((d) => d.meta.has_codes).length, trash: trash.length };
      for (const d of all) {
        counts[d.meta.folder] = (counts[d.meta.folder] ?? 0) + 1;
        for (const own of d.meta.own_folders) counts[OWN + own] = (counts[OWN + own] ?? 0) + 1;
      }
      updateCounts();
      renderDue(due, all, () => void load());
      show();
    } catch (err) {
      if (main.isConnected && current === generation) {
        emptyMessage.hidden = true;
        list.hidden = false;
        list.replaceChildren(h("p", { class: "error" }, "Fehler beim Laden: " + errorMessage(err)));
      }
    }
  };
  showVisibleHome = () => { if (main.isConnected) show(); };
  refreshVisibleHome = () => {
    if (!main.isConnected) return;
    syncTrashButtons();
    void load();
  };
  void load();
}

// Answer box above the letters the answer relies on.
function renderAsk(box: HTMLElement, state: AskState, all: Letter[], retry: () => void): void {
  const label = h("p", { class: "ask-label" }, icon("sparkles", 16), h("span", {}, "Antwort aus deinen Briefen"));
  if (state.status === "loading") {
    box.replaceChildren(label, h("p", { class: "muted" }, "Vaulty fragt die KI …"));
    return;
  }
  if (state.status === "error") {
    if (state.noKey) {
      box.replaceChildren(label, h("p", {}, "Kein OpenAI-Key hinterlegt. ", h("a", { href: "#/settings/ki" }, "Zu den Einstellungen")));
    } else {
      box.replaceChildren(label, h("p", { class: "error" }, "Die Frage ging nicht durch: " + (state.error ?? "")),
        h("button", { type: "button", class: "secondary", onclick: retry }, "Erneut fragen"));
    }
    return;
  }
  const { answer, sources } = state.result!;
  const byId = new Map(all.map((l) => [l.record.id, l]));
  const links = sources.map((id) => byId.get(id)).filter((l): l is Letter => !!l)
    .map((l) => h("a", { href: `#/doc/${l.record.id}` }, l.pub.title || "Brief"));
  const parts: Node[] = [label, h("p", { class: "ask-answer" }, answer)];
  if (links.length) parts.push(h("p", { class: "ask-sources" }, "Quellen: ", ...links.flatMap((a, i) => (i ? [", ", a] : [a]))));
  // An answer without a source letter is marked as such (Prüfrunde 3, B2).
  parts.push(h("p", { class: "muted small" }, links.length
    ? "KI-Antwort. Prüf wichtige Angaben im Brief nach."
    : "KI-Antwort ohne Beleg: Die KI nennt keinen Brief als Quelle. Prüf es selbst nach, bevor du dich darauf verlässt."));
  box.replaceChildren(...parts);
}

// "Frist unklar": the AI saw a deadline but no valid date. Above "Läuft bald ab", only when needed.
function renderUnclear(section: HTMLElement, all: Letter[]): void {
  const items = all.filter((d) => d.meta.deadline_unclear);
  section.hidden = !items.length;
  section.replaceChildren(
    h("h2", {}, icon("alert"), h("span", {}, "Frist unklar, bitte prüfen")),
    h(
      "div",
      { class: "due-list" },
      items.map((d) =>
        h(
          "a",
          { class: "due-item", href: `#/doc/${d.record.id}` },
          h("span", { class: "due-title" }, d.pub.title),
          h("span", { class: "due-when" }, "gelesen: " + d.meta.deadline_unclear)
        )
      )
    )
  );
}

// Done before the deadline: the owner takes it off the list. The deadline is removed from the letter, so the
// reminder mails for it stop too (the server only sends what has a deadline). "Neu lesen" may set it again.
async function clearDeadline(d: Letter, reload: () => void): Promise<void> {
  if (!confirm(`„${d.pub.title || "Brief"}“ als erledigt aus der Liste nehmen? Die Frist wird am Brief entfernt, Erinnerungen dazu kommen nicht mehr.`)) return;
  try {
    await saveLetter(d, { ...d.pub, deadline: "" }, { ...d.meta, deadline_kind: "" });
    toast("Frist entfernt");
    reload();
  } catch (err) {
    toast(err instanceof ConflictError ? "Der Brief wurde inzwischen geändert. Bitte lade die Seite neu." : "Entfernen ging nicht: " + errorMessage(err));
  }
}

// "Läuft bald ab": everything due within the next month (or already overdue).
function renderDue(section: HTMLElement, all: Letter[], reload: () => void): void {
  const dueSoon = all
    .filter((d) => {
      const days = daysUntil(d.pub.deadline);
      return days !== null && days <= 30 && days >= -30;
    })
    .sort((a, b) => a.pub.deadline.localeCompare(b.pub.deadline));

  section.replaceChildren(
    h("h2", {}, icon("alert"), h("span", {}, "Läuft bald ab")),
    dueSoon.length
      ? h(
          "div",
          { class: "due-list" },
          dueSoon.map((d) =>
            h(
              "div", { class: "due-row" },
              h(
                "a",
                { class: "due-item" + ((daysUntil(d.pub.deadline) ?? 0) < 0 ? " over" : ""), href: `#/doc/${d.record.id}` },
                h("span", { class: "due-title" }, d.pub.title),
                h("span", { class: "due-when" }, deadlineText({ deadline: d.pub.deadline, deadline_kind: d.meta.deadline_kind }))
              ),
              h("button", {
                type: "button", class: "icon-only due-done", title: "Erledigt: aus der Liste nehmen",
                "aria-label": `„${d.pub.title || "Brief"}“ als erledigt aus der Liste nehmen`, onclick: () => void clearDeadline(d, reload),
              }, icon("close", 16))
            )
          )
        )
      : h("p", { class: "muted" }, "Im nächsten Monat ist nichts fällig.")
  );
}

const letterView = (d: Letter) => ({ title: d.pub.title || "Neuer Brief", date: d.meta.doc_date || d.record.created });

interface ListOptions {
  /** Sort and group (year or first letter); null = keep the given order. */
  group: SortMode | null;
  selecting: boolean;
  onToggle: (id: string) => void;
}

function renderList(list: HTMLElement, items: Letter[], opts: ListOptions): void {
  const row = (d: Letter) => {
    const link = letterRow(d);
    if (!opts.selecting) return link;
    // While selecting, a tap ticks the letter instead of opening it.
    const box = h("input", { type: "checkbox", checked: selected.has(d.record.id), "aria-label": "Auswählen: " + (d.pub.title || "Brief") });
    box.addEventListener("change", () => opts.onToggle(d.record.id));
    const label = h("label", { class: "doc-row selectable" + (selected.has(d.record.id) ? " picked" : "") }, box, ...Array.from(link.childNodes));
    box.addEventListener("change", () => label.classList.toggle("picked", box.checked));
    return label;
  };
  if (!opts.group) {
    list.replaceChildren(...items.map(row));
    return;
  }
  const groups = groupLetters(items, opts.group, letterView);
  list.replaceChildren(...groups.flatMap((g) => [h("div", { class: "doc-group" }, g.label), ...g.items.map(row)]));
}

function letterRow(d: Letter): HTMLElement {
  const unread = notReadYet(d.record.ai_status);
  const date = formatDay(d.meta.doc_date) || formatDate(d.record.created);
  const note = d.broken ? "lässt sich nicht öffnen" : d.metaBroken ? "Angaben lassen sich nicht öffnen"
    : d.record.ai_status === "waiting" ? "wartet aufs Schwärzen" : unread ? "noch nicht gelesen" : "";
  return h(
    "a",
    { class: "doc-row", href: `#/doc/${d.record.id}` },
    h(
      "span",
      { class: "doc-title" },
      isConfidential(d) ? h("span", { class: "key confidential", title: "Streng vertraulich" }, icon("confidential", 16)) : null,
      d.meta.has_codes ? h("span", { class: "key", title: "Enthält Codes" }, icon("key", 16)) : null,
      h("span", {}, d.pub.title || "Neuer Brief")
    ),
    // A long sender is shortened with "…" (full name on hover); folder and date always stay visible.
    h("span", { class: "doc-meta" }, ...[note, d.meta.sender, d.broken ? "" : folderLabel(d.meta.folder), date]
      .map((text, i) => ({ text, kind: i === 1 ? "doc-sender" : i === 2 ? "doc-folder" : "" })).filter((p) => p.text)
      .map((p, i) => h("span", p.kind ? { class: p.kind, ...(p.kind === "doc-sender" ? { title: p.text } : {}) } : {},
        (i ? " · " : "") + p.text)))
  );
}
