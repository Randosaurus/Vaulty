import { createLetter } from "../letters";
import { newRecordId } from "../api";
import { MAX_LETTER_FILES, LETTER_FULL, emptyMeta } from "../letter";
import { markWhenShown } from "./detail";
import { readAllUnread } from "../read-letter";
import { refreshHome } from "./home";
import { scanPage } from "./scan";
import { takePagePhoto, NO_CAMERA } from "./viewfinder";
import { icon } from "../icons";
import { h, mountOpen, errorMessage, toast } from "../ui";
import * as session from "../session";

/** A part of a multi-file upload: all photos together, or one PDF. */
type Part = { kind: "photos"; count: number } | { kind: "pdf"; file: File };
/** A letter still to be filed: its id is chosen before sending, the same on every try (createLockedDocument). */
type Todo = { id: string; files: File[]; confidential: boolean };

const isPdfFile = (f: File) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf");

// Photos not yet stored are freed when the page is left or Vaulty closes (Prüfrunde 3, A13).
let releasePages: (() => void) | null = null;
session.onLock(() => releasePages?.());

// "Brief hinzufügen" (until 11.12.2026 "Brief reinlegen"): photos are scanned and collected page by page, a PDF is taken as it is.
// Everything is locked on this device before it is uploaded.
export function renderAdd(root: HTMLElement): void {
  const pages: { file: File; url: string }[] = [];
  let busy = false;
  releasePages?.();
  const release = () => {
    pages.forEach((p) => URL.revokeObjectURL(p.url));
    pages.length = 0;
    window.removeEventListener("hashchange", release);
    if (releasePages === release) releasePages = null;
  };
  window.addEventListener("hashchange", release);
  releasePages = release;

  const camera = h("input", { type: "file", accept: "image/*", capture: "environment", hidden: true });
  const picker = h("input", { type: "file", accept: "image/jpeg,image/png,image/webp,application/pdf,.pdf", multiple: true, hidden: true });
  const body = h("div", { class: "add-body" });
  // "Streng vertraulich" (Schwärzen, NEXTSTEPS 1): the letter waits until its secrets are blacked out, the AI only
  // ever gets it with the boxes burned in. Off by default; kept while photos are collected.
  const confidential = h("input", { type: "checkbox" });
  const confidentialBox = h("label", { class: "check add-confidential" }, confidential,
    h("span", {}, "Streng vertraulich", h("span", { class: "muted small" }, "Geheime Stellen schwärzen, bevor die KI liest.")));
  const error = h("p", { class: "error", hidden: true });

  const showError = (msg: string) => {
    error.textContent = msg;
    error.hidden = false;
  };

  // "Foto aufnehmen" opens the live viewfinder. Where the camera cannot run inside the page (no
  // permission, old browser), the next tap opens the phone's own camera app as before: that needs a
  // tap of its own, a page may not open the camera app by itself.
  let liveCamera = true;
  const fromCamera = async () => {
    if (!liveCamera) return camera.click();
    const photo = await takePagePhoto({ onPickFile: () => picker.click() });
    if (releasePages !== release) return; // page left or Vaulty closed meanwhile
    if (photo === NO_CAMERA) {
      liveCamera = false;
      toast("Die Kamera läuft hier nicht direkt. Tippe noch einmal, dann öffnet sich die Kamera-App.");
      return;
    }
    if (photo) await addFiles([photo]);
  };
  const cameraButton = (label: string) =>
    h("button", { type: "button", class: "big-choice camera-only", onclick: () => void fromCamera() }, icon("camera", 28), h("span", {}, label));
  const fileButton = (label: string) =>
    h("button", { type: "button", class: "big-choice", onclick: () => picker.click() }, icon("file", 28), h("span", {}, label));

  const render = () => {
    error.hidden = true;
    if (busy) return;
    if (!pages.length) {
      body.replaceChildren(
        h("div", { class: "choices" }, cameraButton("Foto aufnehmen"), fileButton("Datei wählen (PDF oder Bilder)")),
        confidentialBox
      );
      return;
    }
    body.replaceChildren(
      h("p", { class: "muted" }, pages.length === 1 ? "1 Seite" : `${pages.length} Seiten`),
      h(
        "div",
        { class: "thumbs" },
        pages.map((p, i) =>
          h(
            "figure",
            { class: "thumb" },
            h("img", { src: p.url, alt: `Seite ${i + 1}` }),
            h("figcaption", {}, `Seite ${i + 1}`),
            h(
              "button",
              {
                type: "button",
                class: "thumb-remove",
                "aria-label": `Seite ${i + 1} entfernen`,
                onclick: () => {
                  URL.revokeObjectURL(p.url);
                  pages.splice(i, 1);
                  render();
                },
              },
              icon("close", 14)
            )
          )
        )
      ),
      h(
        "div",
        { class: "add-actions" },
        ...(pages.length >= MAX_LETTER_FILES
          ? [h("p", { class: "muted small" }, LETTER_FULL)]
          : [
              h("button", { type: "button", class: "secondary camera-only", onclick: () => void fromCamera() }, icon("camera"), h("span", {}, "Seite hinzufügen")),
              h("button", { type: "button", class: "secondary desktop-only", onclick: () => picker.click() }, icon("plus"), h("span", {}, "Seite hinzufügen")),
            ]),
        h("button", { type: "button", class: "primary", onclick: () => void upload([pages.map((p) => p.file)]) }, "Fertig")
      ),
      confidentialBox
    );
  };

  // Every photo goes through the scan screen: the page is shown before it is kept. false = left meanwhile.
  const scanPhotos = async (photos: File[]): Promise<boolean> => {
    for (let i = 0; i < photos.length; i++) {
      if (pages.length >= MAX_LETTER_FILES) { toast(LETTER_FULL); break; }
      const scanned = await scanPage(photos[i], photos.length > 1 ? `Bild ${i + 1} von ${photos.length}` : "Seite scannen");
      if (releasePages !== release) return false; // page left or Vaulty closed meanwhile
      if (scanned) pages.push({ file: scanned, url: URL.createObjectURL(scanned) });
    }
    return true;
  };

  // More than one file (NEXTSTEPS 9, 10.12.2026): photos always make one letter together, every PDF may be a
  // letter of its own. The owner decides once: "Ein Brief" or "N Briefe".
  const addFiles = async (files: File[]) => {
    const pdfs = files.filter(isPdfFile);
    const photos = files.filter((f) => !isPdfFile(f));
    // Photos always make one letter together, and a letter holds at most MAX_LETTER_FILES (Prüfrunde 5).
    const room = Math.max(0, MAX_LETTER_FILES - pages.length);
    if (photos.length > room) {
      photos.splice(room);
      toast(LETTER_FULL);
      if (!photos.length && !pdfs.length) { render(); return; }
    }
    try {
      if (!pdfs.length) {
        if (await scanPhotos(photos)) render();
        return;
      }
      // The photos (new and already taken) are one block; every PDF is a part of its own.
      const photoCount = photos.length + pages.length;
      const parts: Part[] = [...(photoCount ? [{ kind: "photos" as const, count: photoCount }] : []), ...pdfs.map((file) => ({ kind: "pdf" as const, file }))];
      if (parts.length === 1) {
        await upload([pdfs]);
        return;
      }
      const answer = await askHowMany(photoCount + pdfs.length, parts);
      if (!answer) { render(); return; }
      if (!(await scanPhotos(photos))) return;
      const photoFiles = pages.map((p) => p.file);
      // In the order the owner set: for "Ein Brief" the first part becomes page 1.
      const groups = answer.order.map((part) => (part.kind === "photos" ? photoFiles : [part.file])).filter((group) => group.length);
      await upload(answer.choice === "one" ? [groups.flat()] : groups);
    } catch (err) {
      render();
      showError(errorMessage(err));
    }
  };

  // "Ablegen als: Ein Brief / N Briefe", inline on this page (no pop-up), with the files in a list that can be
  // put in order: the browser hands them over in its own order (Windows puts the last one clicked first).
  // null = cancelled.
  const askHowMany = (fileCount: number, start: Part[]) =>
    new Promise<{ choice: "one" | "each"; order: Part[] } | null>((resolve) => {
      error.hidden = true;
      const order = [...start];
      const list = h("ol", { class: "split-order", "aria-label": "Reihenfolge" });
      const name = (part: Part) => (part.kind === "photos" ? (part.count === 1 ? "1 Foto" : `${part.count} Fotos`) : part.file.name);
      const drawList = (focus?: { index: number; dir: "up" | "down" }) => {
        const move = (i: number, by: -1 | 1) => {
          [order[i], order[i + by]] = [order[i + by], order[i]];
          drawList({ index: i + by, dir: by < 0 ? "up" : "down" });
        };
        list.replaceChildren(...order.map((part, i) =>
          h("li", {},
            h("span", { class: "split-num" }, `${i + 1}`),
            h("span", { class: "split-name" }, name(part)),
            h("button", { type: "button", class: "secondary icon-btn", "data-dir": "up", title: "Nach oben", "aria-label": `${name(part)} nach oben`, disabled: i === 0, onclick: () => move(i, -1) }, icon("up")),
            h("button", { type: "button", class: "secondary icon-btn", "data-dir": "down", title: "Nach unten", "aria-label": `${name(part)} nach unten`, disabled: i === order.length - 1, onclick: () => move(i, 1) }, icon("down")))));
        // keep the keyboard on the moved file; at the end of the list on the arrow that still works
        if (focus) {
          const row = list.children[focus.index];
          const btn = row?.querySelector<HTMLButtonElement>(`[data-dir="${focus.dir}"]:not(:disabled)`) ?? row?.querySelector<HTMLButtonElement>("button:not(:disabled)");
          btn?.focus();
        }
      };
      drawList();
      body.replaceChildren(
        h("div", { class: "card form add-split" },
          h("p", {}, `${fileCount} Dateien ausgewählt. Ablegen als:`),
          h("p", { class: "muted small" }, "Fotos bleiben immer zusammen ein Brief, andere Dateien können einzeln abgelegt werden. Bei „Ein Brief“ gilt diese Reihenfolge:"),
          list,
          // More files than one letter holds: only "N Briefe" (Prüfrunde 5).
          fileCount > MAX_LETTER_FILES ? h("p", { class: "muted small" }, `„Ein Brief“ nicht möglich: höchstens ${MAX_LETTER_FILES} Seiten.`) : null,
          h("div", { class: "split-actions" },
            h("button", { type: "button", class: "secondary", disabled: fileCount > MAX_LETTER_FILES, onclick: () => resolve({ choice: "one", order }) }, "Ein Brief"),
            h("button", { type: "button", class: "secondary", onclick: () => resolve({ choice: "each", order }) }, `${order.length} Briefe`),
            h("button", { type: "button", class: "secondary", onclick: () => resolve(null) }, "Abbrechen"))));
    });

  // Every group of files becomes one letter. One letter opens right away; several go to the list, where the
  // AI reads them one after the other.
  const upload = (groups: File[][]) =>
    fileLetters(groups.map((files) => ({ id: newRecordId(), files, confidential: confidential.checked })), groups.length, []);

  // What a letter still to be filed is called on the page.
  const label = (files: File[]) => {
    if (files.length === 1 && isPdfFile(files[0])) return files[0].name;
    const photos = files.filter((f) => !isPdfFile(f)).length;
    if (photos === files.length) return photos === 1 ? "1 Foto" : `${photos} Fotos`;
    return `Ein Brief aus ${files.length} Dateien`;
  };

  // Files letter by letter (Prüfrunde 5). Each letter has its id before it is sent, the same on every try, so a
  // lost answer never makes it twice (createLockedDocument). A letter that is filed leaves the page at once; on a
  // failure only the rest stays, by name, with "Erneut versuchen".
  const fileLetters = async (todo: Todo[], total: number, made: string[]) => {
    busy = true;
    error.hidden = true;
    const status = h("p", {});
    body.replaceChildren(h("div", { class: "spinner-box" }, h("div", { class: "spinner" }), status));
    while (todo.length) {
      const next = todo[0];
      status.textContent = "Wird verschlossen und abgelegt …" + (total > 1 ? ` (${made.length + 1} von ${total})` : "");
      try {
        const plain = await Promise.all(
          next.files.map(async (f) => ({ mime: isPdfFile(f) ? "application/pdf" : f.type || "image/jpeg", bytes: new Uint8Array(await f.arrayBuffer()) }))
        );
        // a confidential letter waits on the server from its first moment (letters.ts, stempel.pb.js)
        await createLetter(plain, next.id, "Neuer Brief", next.confidential ? { ...emptyMeta(), confidential: true } : emptyMeta());
      } catch (err) {
        if (releasePages !== release) return; // page left or Vaulty closed meanwhile
        showRetry(todo, total, made, err);
        // What is filed is read now, not only at the next opening.
        if (made.length) void readAllUnread(refreshHome);
        return;
      }
      made.push(next.id);
      todo.shift();
      for (let i = pages.length - 1; i >= 0; i--) {
        if (next.files.includes(pages[i].file)) { URL.revokeObjectURL(pages[i].url); pages.splice(i, 1); }
      }
    }
    busy = false;
    const secret = confidential.checked;
    if (made.length === 1) {
      toast("Brief abgelegt");
      // confidential: straight on to blacking out (the letter waits until then)
      if (secret) markWhenShown(made[0]);
      window.location.hash = `#/doc/${made[0]}`;
      return;
    }
    toast(secret ? `${made.length} Briefe abgelegt, sie warten aufs Schwärzen` : `${made.length} Briefe abgelegt`);
    window.location.hash = "#/";
    // The list shows the new letters at once; each finished reading refreshes it (as after opening Vaulty).
    void readAllUnread(refreshHome);
  };

  const showRetry = (todo: Todo[], total: number, made: string[], err: unknown) => {
    const cancel = () => {
      busy = false;
      // Something is filed: the rest is dropped and the list shows what is there. Nothing filed: back to the
      // photos as they were (PDFs are chosen again).
      if (made.length) window.location.hash = "#/";
      else render();
    };
    body.replaceChildren(
      h("div", { class: "card form add-retry" },
        h("p", {}, made.length ? `${made.length} von ${total} Briefen abgelegt. Noch nicht abgelegt:` : "Nicht abgelegt:"),
        h("ul", {}, todo.map((item) => h("li", {}, label(item.files)))),
        h("p", { class: "error" }, "Ablegen fehlgeschlagen: " + errorMessage(err)),
        h("div", { class: "split-actions" },
          h("button", { type: "button", class: "primary", onclick: () => void fileLetters(todo, total, made) }, "Erneut versuchen"),
          h("button", { type: "button", class: "secondary", onclick: cancel }, "Abbrechen"))));
  };

  const onPicked = (input: HTMLInputElement) => {
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (files.length) void addFiles(files);
  };
  camera.addEventListener("change", () => onPicked(camera));
  picker.addEventListener("change", () => onPicked(picker));

  render();
  mountOpen(
    root,
    h(
      "header",
      { class: "topbar" },
      h("a", { class: "back", href: "#/", "aria-label": "Zurück" }, icon("back"), h("span", {}, "Zurück")),
      h("h1", { class: "page-title" }, "Brief hinzufügen")
    ),
    h("main", { class: "content narrow" }, body, error, camera, picker)
  );
}
