import { MAX_LETTER_FILES, LETTER_FULL, BLACKED_PART, isSecretFact, type Fact } from "../letter";
import { titleWithoutSecrets } from "../text-redact";
import { folderLabel, formatDate, formatDay, deadlineText, daysUntil } from "../api";
import {
  getLetter, loadPages, appendPages, moveToTrash, restoreFromTrash, deleteForever, isTrashed, isConfidential, isVisualPage, isHideablePage, partOf, saveLetter,
  type Letter, type Page,
} from "../letters";
import { pageKey, attachmentKey, setKey, hiddenIndices, pagesWord } from "../hidden-pages";
import { boxesOn, redactionPage } from "../redact-pure";
import { passageFrames } from "../mail-frames";
import { AI_ERROR_TEXT } from "../ai";
import { isReading, waitingForKey, readError, readLetter, readingElsewhere, unread, type ReadResult } from "../read-letter";
import { scanPage } from "./scan";
import { takePagePhoto, NO_CAMERA } from "./viewfinder";
import { icon } from "../icons";
import { renderPdfPages, type PdfView } from "../pdfview";
import type { FullSource } from "./fullview";
import { h, mountOpen, toast, errorMessage, copyText, OUTDATED_TEXT } from "../ui";
import { findRelatedCancellation, startEntryFromLetter } from "../mappe";
import { isListFact } from "../notfall";
import * as session from "../session";
import { loadOwnFolders, cachedOwnFolders } from "../own-folders";
import { ownFolderPicker } from "./own-folder-picker";
import { ConflictError } from "../api";
import { neighbours } from "../browse";

/** While another device reads the shown letter: looks again every few seconds (only one such look at a time). */
let elsewherePoll = 0;

/** A letter just filed as "streng vertraulich" opens with the marking screen (Schwärzen, add.ts). */
let markOnShow: string | null = null;
export function markWhenShown(id: string): void {
  markOnShow = id;
}

export async function renderDetail(root: HTMLElement, id: string): Promise<void> {
  // Previous/next in the list the letter was opened from: PC in the top bar, phones as a row at the end of the page.
  const near = neighbours(id);
  const go = (to: string | null) => () => { if (to) window.location.hash = `#/doc/${to}`; };
  const count = () => h("span", { class: "browse-count" }, near ? `${near.index + 1} von ${near.total}` : "");
  const browseTop = () =>
    near
      ? h("div", { class: "browse browse-top" }, count(),
          h("button", { type: "button", class: "secondary icon-btn", title: "Vorheriger Brief", "aria-label": "Vorheriger Brief", disabled: !near.prev, onclick: go(near.prev) }, icon("back")),
          h("button", { type: "button", class: "secondary icon-btn", title: "Nächster Brief", "aria-label": "Nächster Brief", disabled: !near.next, onclick: go(near.next) }, icon("chevron")))
      : null;
  const browseRow = () =>
    near
      ? h("nav", { class: "browse browse-row", "aria-label": "Briefe blättern" },
          h("button", { type: "button", class: "browse-step", disabled: !near.prev, onclick: go(near.prev) }, icon("back", 16), h("span", {}, "Vorheriger")),
          count(),
          h("button", { type: "button", class: "browse-step", disabled: !near.next, onclick: go(near.next) }, h("span", {}, "Nächster"), icon("chevron", 16)))
      : null;
  const topbar = (title: string, browse = false) =>
    h(
      "header",
      { class: "topbar" + (browse && near ? " browsing" : "") },
      h("a", { class: "back", href: "#/", "aria-label": "Zurück" }, icon("back"), h("span", {}, "Zurück")),
      h("h1", { class: "page-title" }, title),
      browse ? browseTop() : null
    );

  let letter: Letter;
  let cachedFolders: { id: string; name: string }[] = [];
  try {
    letter = await getLetter(id);
    cachedFolders = await loadOwnFolders().catch(() => []);
  } catch (err) {
    mountOpen(root, topbar("Brief"), h("main", { class: "content" }, h("p", { class: "error" }, "Brief nicht gefunden: " + errorMessage(err))));
    return;
  }

  const onPage = () => session.isUnlocked() && window.location.hash === `#/doc/${id}`;
  const rerender = () => {
    if (onPage()) void renderDetail(root, id);
  };
  // Shown anew only when reading changed something: an old tab reads nothing, and showing the letter anew would
  // start the next try at once, again and again (Prüfrunde 6).
  const afterRead = (result: ReadResult) => {
    if (result !== "nothing") rerender();
  };
  const { record, pub, meta } = letter;
  const trashed = isTrashed(letter);

  // A fresh letter has not been read yet: start right away (unless we know there is no key).
  const canRead = !letter.broken && !trashed;
  // Another device (or another tab) is reading it: wait for its result instead of reading it twice.
  const elsewhere = canRead && readingElsewhere(id);
  if (canRead && !elsewhere && (isReading(id) || (unread(record.ai_status) && !waitingForKey(id)))) {
    // A spinner that was shown goes away in any case.
    void readLetter(id).then((result) => (busy ? rerender() : afterRead(result)));
  }
  const busy = isReading(id) && !elsewhere;
  window.clearInterval(elsewherePoll);
  if (elsewhere) {
    elsewherePoll = window.setInterval(() => {
      if (!onPage()) return window.clearInterval(elsewherePoll);
      if (isReading(id)) return;
      // Takes over by itself once the other device's mark is older than 10 minutes (read-letter.ts).
      void readLetter(id).then((result) => {
        if (result === "elsewhere" || !onPage()) return;
        window.clearInterval(elsewherePoll);
        rerender();
      });
    }, 5000);
  }
  // Prüfrunde 2, B4: also for a letter saved by hand that the AI never read (no counter, no model).
  // Letters read before the counter existed (model set, counter 0) stay without the hint: unknown.
  const neverRead = record.ai_status === "done" && !meta.ai_model && !(meta.read_pages > 0);
  const newPages = record.ai_status === "done" && meta.read_pages > 0 && record.pages.length > meta.read_pages;

  // Schwärzen (NEXTSTEPS 1): the marking screen over the letter; saved with "Fertig", the letter is then read.
  const mark = async () => {
    const { openMarking } = await import("./mark");
    if (await openMarking(id)) rerender();
  };

  const reread = () => {
    // A normal letter goes to the AI as it is: a locked fact only keeps its value out of "Vaulty fragen", the page
    // still shows it (Schwärzen, Schritt 6). Said here, with the way out.
    const secrets = !isConfidential(letter) && meta.facts.some((f) => isSecretFact(f) && f.value.trim())
      ? " Die KI sieht dabei auch die geheimen Angaben wieder. Willst du das nicht, mach den Brief streng vertraulich."
      : "";
    if (record.ai_status === "done" && !letter.metaBroken && !confirm("Neu lesen? Deine Korrekturen an diesem Brief werden dabei überschrieben." + secrets)) return;
    void readLetter(id, true).then(afterRead);
    rerender();
  };
  const rereadButton = (label = "Neu lesen") =>
    h("button", { type: "button", class: "secondary", onclick: reread, disabled: busy || elsewhere || record.ai_status === "waiting" || (isConfidential(letter) && letter.metaBroken) }, icon("refresh"), h("span", {}, label));

  // ---------- notices ----------
  const notices: (HTMLElement | null)[] = [];
  if (trashed) {
    notices.push(h("div", { class: "notice" }, h("span", {}, "Dieser Brief liegt im Papierkorb.")));
  }
  if (letter.broken) {
    notices.push(h("div", { class: "notice error-box" }, h("span", {}, letter.broken)));
  } else if (elsewhere) {
    notices.push(h("div", { class: "notice" }, h("div", { class: "spinner small" }), h("span", {}, "Wird gerade woanders gelesen …")));
  } else if (busy) {
    notices.push(h("div", { class: "notice" }, h("div", { class: "spinner small" }), h("span", {}, "Die KI liest den Brief …")));
  } else if (letter.metaBroken) {
    notices.push(
      h(
        "div",
        { class: "notice error-box" },
        h("span", {}, "Die Angaben zu diesem Brief lassen sich nicht öffnen. Das Original ist unversehrt." +
          (isConfidential(letter) ? " Weil der Brief streng vertraulich ist, liest die KI ihn so nicht." : "")),
        trashed || isConfidential(letter) ? null : rereadButton()
      )
    );
  } else if (record.ai_status === "waiting" && !trashed) {
    // Schwärzen (NEXTSTEPS 1): nothing reads it before the owner has marked what to black out.
    notices.push(h("div", { class: "notice" }, h("span", {}, "Wartet aufs Schwärzen. Die KI liest den Brief erst im Anschluss."),
      letter.metaBroken ? null : h("button", { type: "button", class: "secondary", onclick: () => void mark() }, icon("confidential"), h("span", {}, "Schwärzen"))));
  } else if (waitingForKey(id) && !trashed) {
    notices.push(
      h("div", { class: "notice" }, h("span", {}, "Kein OpenAI-Key hinterlegt, deshalb liest die KI nicht. "), h("a", { class: "secondary", href: "#/settings/ki" }, "Einstellungen"))
    );
  } else if (record.ai_status === "error" && !trashed) {
    const own = readError(id);
    const text = own ?? AI_ERROR_TEXT[record.ai_error] ?? AI_ERROR_TEXT.sonstiges;
    // After two crashes the text is a whole sentence of its own (ai.ts).
    const shown = !own && record.ai_error === "abgebrochen" ? text : "Lesen hat nicht geklappt: " + text;
    notices.push(
      h(
        "div",
        { class: "notice error-box" },
        h("span", {}, shown),
        text === OUTDATED_TEXT
          ? h("button", { type: "button", class: "secondary", onclick: () => window.location.reload() }, "Neu laden")
          : h("button", { type: "button", class: "secondary", onclick: () => { void readLetter(id, true).then(afterRead); rerender(); } }, "Erneut versuchen")
      )
    );
  } else if (neverRead && !trashed) {
    notices.push(h("div", { class: "notice" }, h("span", {}, "Die KI hat diesen Brief noch nicht gelesen."), rereadButton("Lesen")));
  } else if (newPages && !trashed) {
    notices.push(h("div", { class: "notice" }, h("span", {}, "Neue Seiten noch nicht gelesen."), rereadButton()));
  }
  // Prüfrunde 2, B5: what the AI left out at the last reading (long PDF, unreadable or unknown attachments)
  const skipped = Array.isArray(meta.ai_skipped) ? meta.ai_skipped.filter((note) => typeof note === "string") : [];
  if (skipped.length && record.ai_status === "done" && !busy && !letter.broken && !trashed) {
    notices.push(h("div", { class: "notice" }, h("span", {},
      "Nicht alles gelesen: " + skipped.join("; ") + ". Wichtige Angaben daraus bitte selbst eintragen.")));
  }
  if (meta.deadline_unclear && !letter.broken) {
    notices.push(
      h(
        "div",
        { class: "notice error-box" },
        h(
          "span",
          {},
          `Frist unklar: Die KI hat „${meta.deadline_unclear}“ gelesen, das ist kein gültiges Datum. Bitte am Original prüfen und unter „Bearbeiten“ eintragen.`
        )
      )
    );
  }

  const facts = meta.facts ?? [];
  const days = daysUntil(pub.deadline);
  // Same as the list: sender · folder · date; without a date in the letter the day it was filed.
  const metaLine = [meta.sender, letter.broken ? "" : folderLabel(meta.folder), formatDay(meta.doc_date) || formatDate(letter.record.created)]
    .filter(Boolean).join(" · ");

  // No "capture": on the phone the system then offers camera, photo library and files itself.
  const appendInputFile = h("input", { type: "file", accept: "image/jpeg,image/png,image/webp,application/pdf,.pdf", multiple: true, hidden: true });
  const appendFiles = async (files: File[]) => {
    if (!files.length) return;
    // Said before anything is scanned or sent (Prüfrunde 5): the server would refuse the whole lot.
    const room = MAX_LETTER_FILES - letter.record.pages.length;
    if (files.length > room) {
      toast(room > 0 ? (room === 1 ? "Noch 1 Seite frei." : `Noch ${room} Seiten frei.`) : LETTER_FULL);
      return;
    }
    try {
      const prepared: Page[] = [];
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        if (f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf")) {
          prepared.push({ mime: "application/pdf", bytes: new Uint8Array(await f.arrayBuffer()) });
          continue;
        }
        // A photo goes through the scan screen first; a discarded one is simply left out.
        const scanned = await scanPage(f, files.length > 1 ? `Bild ${i + 1} von ${files.length}` : "Seite scannen");
        if (window.location.hash !== `#/doc/${id}` || !session.isUnlocked()) return; // page left or Vaulty closed meanwhile
        if (scanned) prepared.push({ mime: "image/jpeg", bytes: new Uint8Array(await scanned.arrayBuffer()) });
      }
      if (!prepared.length) return;
      const updated = await appendPages(await getLetter(id), prepared);
      toast(prepared.length === 1 ? "Seite angehängt" : `${prepared.length} Seiten angehängt`);
      // Confidential: the new page has no boxes yet, the letter waits; marking opens right away (Schwärzen).
      if (isConfidential(updated) && !updated.metaBroken && onPage()) {
        const { openMarking } = await import("./mark");
        await openMarking(id);
      }
      rerender();
    } catch (err) {
      toast("Anhängen fehlgeschlagen: " + errorMessage(err));
    }
  };
  appendInputFile.addEventListener("change", () => {
    const files = Array.from(appendInputFile.files ?? []);
    appendInputFile.value = "";
    void appendFiles(files);
  });
  // On a phone "Seite anhängen" opens the live viewfinder; its button "Datei" leads to the phone's own
  // choice (photo library, files). On a computer, and where the camera cannot run inside the page, the
  // file choice opens straight away.
  let liveCamera = true;
  const onAppendClick = async () => {
    if (!liveCamera || !window.matchMedia("(pointer: coarse)").matches) return appendInputFile.click();
    const photo = await takePagePhoto({ onPickFile: () => appendInputFile.click() });
    if (window.location.hash !== `#/doc/${id}` || !session.isUnlocked()) return; // page left or Vaulty closed meanwhile
    if (photo === NO_CAMERA) {
      liveCamera = false;
      toast("Die Kamera läuft hier nicht direkt. Tippe noch einmal, dann öffnet sich die Auswahl des Handys.");
      return;
    }
    if (photo) await appendFiles([photo]);
  };

  // Done before the deadline, or the deadline does not matter: the owner takes it off the letter. The
  // reminder mails for it stop too; "Neu lesen" may set it again. Same as the X in "Läuft bald ab".
  const removeDeadline = async () => {
    if (!confirm("Frist an diesem Brief entfernen? Erinnerungen dazu kommen dann nicht mehr.")) return;
    try {
      const fresh = await getLetter(id);
      // Only the deadline shown here: one set meanwhile on another device stays, and the page shows it (Prüfrunde 5).
      if (fresh.pub.deadline !== pub.deadline || fresh.meta.deadline_kind !== meta.deadline_kind) {
        toast("Frist wurde inzwischen geändert.");
        rerender();
        return;
      }
      await saveLetter(fresh, { ...fresh.pub, deadline: "" }, { ...fresh.meta, deadline_kind: "" });
      toast("Frist entfernt");
      rerender();
    } catch (err) {
      toast(err instanceof ConflictError ? "Der Brief wurde inzwischen geändert. Bitte lade die Seite neu." : "Entfernen ging nicht: " + errorMessage(err));
    }
  };

  // A secret the AI saw blacked out is filled in right here, in its row (Schwärzen, Schritt 4): a value blacked out
  // whole or in part ("[geschwärzt] nach 12 Monaten"). Filled in, it is secret.
  const canFill = !letter.broken && !letter.metaBroken && !isTrashed(letter);
  const fillable = (f: Fact) => canFill && (!f.value || BLACKED_PART.test(f.value));
  const fillIn = (place: HTMLElement, index: number, fact: Fact) => {
    const input = h("input", { type: "text", class: "mono", autocomplete: "off", spellcheck: "false", maxlength: 500, "aria-label": fact.label });
    input.value = fact.value;
    const save = async () => {
      const value = input.value.trim();
      if (!value || value === fact.value) return;
      ok.disabled = true;
      try {
        const fresh = await getLetter(id);
        const same = fresh.meta.facts[index];
        // Only the row shown here: changed meanwhile on another device, the page shows that instead.
        if (!same || same.label !== fact.label || same.value !== fact.value) {
          toast("Die Angabe wurde inzwischen geändert.");
          rerender();
          return;
        }
        const facts = fresh.meta.facts.map((f, i) => (i === index ? { label: f.label, value, secret: true } : f));
        const title = titleWithoutSecrets(fresh.pub.title, facts, fresh.meta.redacted_text);
        await saveLetter(fresh, { ...fresh.pub, title }, { ...fresh.meta, facts });
        toast("Gespeichert");
        rerender();
      } catch (err) {
        ok.disabled = false;
        toast(err instanceof ConflictError ? "Der Brief wurde inzwischen geändert. Bitte lade die Seite neu." : "Speichern nicht möglich: " + errorMessage(err));
      }
    };
    const ok = h("button", { type: "button", class: "icon-only", title: "Speichern", "aria-label": "Speichern", onclick: () => void save() }, icon("check"));
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") void save();
      if (ev.key === "Escape") rerender();
    });
    place.replaceChildren(h("div", { class: "fact-fill-row" }, input, ok));
    input.focus();
    // the blacked-out part is chosen, so typing replaces just it
    const part = BLACKED_PART.exec(fact.value);
    if (part) input.setSelectionRange(part.index, part.index + part[0].length);
  };

  const toTrash = async () => {
    try {
      await moveToTrash(await getLetter(id));
      toast("In den Papierkorb gelegt");
      window.location.hash = "#/";
    } catch (err) {
      toast("Ging nicht: " + errorMessage(err));
    }
  };
  const restore = async () => {
    try {
      await restoreFromTrash(await getLetter(id));
      toast("Wiederhergestellt");
      rerender();
    } catch (err) {
      toast("Ging nicht: " + errorMessage(err));
    }
  };
  const removeForever = async () => {
    if (!confirm(`„${pub.title}“ endgültig löschen? Das lässt sich nicht rückgängig machen.`)) return;
    try {
      await deleteForever(letter);
      toast("Endgültig gelöscht");
      window.location.hash = "#/trash";
    } catch (err) {
      toast("Löschen fehlgeschlagen: " + errorMessage(err));
    }
  };

  // "In Notfallmappe": for contracts, insurances and banks, and letters elsewhere with a contract or customer number.
  // Opens the Mappe with a prefilled entry. It never says whether the letter is already in the Mappe: that would be
  // a guess from numbers, and a wrong guess misleads (08.12.2026). The list stands right below the new entry.
  function mappeButton(): HTMLElement | null {
    if (!canRead || letter.metaBroken) return null;
    if (!["contracts", "insurance", "bank"].includes(meta.folder) && !meta.facts.some(isListFact)) return null;
    return h("button", { type: "button", class: "secondary", onclick: () => startEntryFromLetter(letter) },
      icon("folder-heart"), h("span", {}, "In Notfallmappe"));
  }

  const actions = trashed
    ? [
        h("button", { type: "button", class: "secondary", onclick: restore }, icon("refresh"), h("span", {}, "Wiederherstellen")),
        h("button", { type: "button", class: "secondary danger", onclick: removeForever }, icon("trash"), h("span", {}, "Endgültig löschen")),
      ]
    : [
        canRead ? h("a", { class: "secondary", href: `#/doc/${id}/edit` }, icon("edit"), h("span", {}, "Bearbeiten")) : null,
        canRead ? h("button", { type: "button", class: "secondary", onclick: () => void onAppendClick() }, icon("plus"), h("span", {}, "Seite anhängen")) : null,
        canRead ? rereadButton() : null,
        canRead && isConfidential(letter) && !letter.metaBroken
          ? h("button", { type: "button", class: "secondary", onclick: () => void mark() }, icon("confidential"), h("span", {}, "Schwärzen"))
          : null,
        mappeButton(),
        h("button", { type: "button", class: "secondary danger", onclick: toTrash }, icon("trash"), h("span", {}, "Papierkorb")),
      ];

  // "Eigene Ordner: [Umzug 2026, Steuer 2026 ▾]": ticks save at once, the page stays as it is.
  function ownFolderLine(): HTMLElement {
    const picker = ownFolderPicker(cachedFolders, meta.own_folders, async (_ids, step) => {
      try {
        // Only this one tick, on the letter as it is now: a folder another device set or took away meanwhile
        // stays as it is there (Prüfrunde 6).
        const fresh = await getLetter(id);
        const stored = fresh.meta.own_folders;
        const next = step.add ? (stored.includes(step.add) ? stored : [...stored, step.add]) : stored.filter((x) => x !== step.remove);
        if (next.length !== stored.length) await saveLetter(fresh, fresh.pub, { ...fresh.meta, own_folders: next });
        const name = (x?: string) => cachedOwnFolders().find((f) => f.id === x)?.name ?? "";
        toast(step.add ? `In „${name(step.add)}“ gelegt` : `Aus „${name(step.remove)}“ genommen`);
        return next;
      } catch (err) {
        toast(err instanceof ConflictError ? "Der Brief wurde inzwischen geändert. Bitte nochmal versuchen." : "Ging nicht: " + errorMessage(err));
        return false;
      }
    });
    return h("div", { class: "own-line muted" }, h("span", {}, "Eigene Ordner:"), picker.el);
  }

  const ended = meta.contract_ended === true;
  const contractStatus = h("p", { class: "error meta", hidden: !ended }, ended ? "Vertrag beendet" : null);
  const info = h(
    "section",
    { class: "info" },
    notices,
    h("h2", { class: "doc-heading" },
      isConfidential(letter) ? h("span", { class: "key confidential", title: "Streng vertraulich" }, icon("confidential", 18)) : null,
      meta.has_codes ? h("span", { class: "key", title: "Enthält Codes" }, icon("key", 18)) : null,
      h("span", {}, pub.title || "Neuer Brief")),
    metaLine ? h("p", { class: "muted meta" }, metaLine) : null,
    canRead && !letter.metaBroken ? ownFolderLine() : null,
    contractStatus,
    pub.deadline
      ? h(
          "div",
          { class: "deadline-row" },
          h("p", { class: "deadline" + (days !== null && days <= 30 ? (days < 0 ? " over" : " soon") : "") }, deadlineText({ deadline: pub.deadline, deadline_kind: meta.deadline_kind })),
          canRead && !letter.metaBroken && !isTrashed(letter)
            ? h("button", { type: "button", class: "icon-only due-done", title: "Frist entfernen", "aria-label": "Frist entfernen", onclick: () => void removeDeadline() }, icon("close", 16))
            : null
        )
      : null,
    meta.summary ? h("p", { class: "summary" }, meta.summary) : null,
    facts.length
      ? h(
          "div",
          { class: "facts" },
          facts.map((f, index) =>
            h(
              "div",
              { class: "fact" },
              h(
                "div",
                { class: "fact-label" },
                f.label,
                isSecretFact(f) ? h("span", { class: "fact-secret-mark", title: "Geheim: geht nie an die KI", "aria-label": "geheim" }, icon("lock", 14)) : null
              ),
              fillable(f)
                ? h("div", { class: "fact-value" },
                    f.value ? h("div", {}, f.value) : null,
                    h("button", { type: "button", class: "secondary fact-fill", onclick: (ev: Event) => fillIn((ev.currentTarget as HTMLElement).parentElement!, index, f) }, "eintragen"))
                : h("div", { class: "fact-value" }, f.value || "geschwärzt"),
              // copying "[geschwärzt]" helps nobody
              f.value && !BLACKED_PART.test(f.value)
                ? h(
                    "button",
                    {
                      type: "button",
                      class: "icon-only",
                      "aria-label": `${f.label} kopieren`,
                      title: "Kopieren",
                      onclick: async () => toast((await copyText(f.value)) ? "Kopiert" : "Kopieren ging nicht"),
                    },
                    icon("copy")
                  )
                : null
            )
          )
        )
      : null,
    h("div", { class: "actions" }, actions),
    meta.full_text ? h("details", { class: "fulltext" }, h("summary", {}, "Erkannter Text"), h("pre", {}, meta.full_text)) : null,
    meta.ai_model && meta.ai_meta
      ? h(
          "p",
          { class: "small muted" },
          `Gelesen mit ${meta.ai_model}` +
            (meta.ai_meta.durationMs ? ` · ${(meta.ai_meta.durationMs / 1000).toFixed(1).replace(".", ",")} s` : "") +
            (meta.ai_meta.costUsd != null ? ` · ca. ${(meta.ai_meta.costUsd * 100).toFixed(2).replace(".", ",")} Cent` : "")
        )
      : null,
    appendInputFile
  );

  // ---------- original column ----------
  const original = h("section", { class: "original" });
  if (!letter.broken) void renderOriginal(original, letter);

  mountOpen(root, topbar(pub.title || "Brief", true), h("main", { class: "detail" }, info, original, browseRow()));
  if (markOnShow === id) {
    markOnShow = null;
    if (record.ai_status === "waiting" && isConfidential(letter) && !letter.metaBroken) void mark();
  }
  if (!ended) {
    // Load the link independently so a list request never delays opening the letter.
    void findRelatedCancellation(letter).then((cancellationId) => {
      if (!cancellationId || !contractStatus.isConnected) return;
      contractStatus.append(h("a", { class: "contract-cancellation", href: `#/doc/${cancellationId}` }, "Zugehöriger Vertrag beendet"));
      contractStatus.hidden = false;
    }).catch((err) => console.warn("Kündigungsbestätigung konnte nicht zugeordnet werden:", err));
  }
}

const EXT: Record<string, string> = { "application/pdf": ".pdf", "image/png": ".png", "image/webp": ".webp", "image/jpeg": ".jpg" };

function downloadBlob(blob: Blob, filename: string): void {
  const href = URL.createObjectURL(blob);
  const a = h("a", { href, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

const TEXT_PREVIEW = /\.(txt|md|csv|docx|xlsx)$/i;

/**
 * One row per mail attachment: name, "Vorschau" and download.
 * PDF and images come with `visual` (already drawn, so printing still has them); text files load on first opening.
 * Closed at first unless the owner left it open (`open`); `onToggle` hears every opening and closing by hand.
 */
function attachmentHeading(
  page: Page,
  visual: HTMLElement | undefined,
  open: boolean,
  onToggle: (open: boolean) => void
): { row: HTMLElement; preview: HTMLElement | null } {
  const filename = page.filename!;
  const row = h("div", { class: "attachment-row" }, h("span", { class: "attachment-name" }, icon("file"), filename));
  const actions = h("div", { class: "actions" });
  let preview: HTMLElement | null = null;
  const textPreview = !isVisualPage(page) && TEXT_PREVIEW.test(filename);
  if (visual || textPreview) {
    const body = visual ?? h("div", { class: "attachment-preview" });
    preview = body;
    const toggle = h("button", { type: "button", class: "secondary" });
    let loaded = !!visual;
    let works = true;
    const show = async (shown: boolean) => {
      body.hidden = !shown;
      toggle.setAttribute("aria-expanded", String(shown));
      toggle.textContent = shown ? "Vorschau schließen" : "Vorschau";
      if (!shown || loaded) return;
      loaded = true;
      body.textContent = "Vorschau wird geöffnet …";
      try {
        const { attachmentPreview } = await import("../attachment-preview");
        body.replaceChildren(await attachmentPreview(filename, page.bytes));
      } catch {
        works = false;
        body.textContent = "Vorschau konnte nicht geöffnet werden. Du kannst den Anhang herunterladen.";
      }
    };
    // A preview counts as left open only once it has worked (Prüfrunde 5); one that no longer opens is
    // no longer opened by itself next time.
    toggle.addEventListener("click", () => {
      const opening = !!body.hidden;
      if (!opening) { onToggle(false); void show(false); return; }
      void show(true).then(() => { if (works && !body.hidden) onToggle(true); });
    });
    void show(open).then(() => { if (open && !works) onToggle(false); });
    actions.append(toggle);
  }
  const originalMail = page.filename === "Original-Mail.eml";
  actions.append(h("button", {
    type: "button", class: "secondary",
    onclick: () => downloadBlob(new Blob([page.bytes], { type: "application/octet-stream" }), filename),
  }, icon("download"), originalMail ? "Mail herunterladen" : "Anhang herunterladen"));
  row.append(actions);
  return { row, preview };
}

let releaseOriginal: (() => void) | null = null;
session.onLock(() => releaseOriginal?.());

// All pages below each other at full width. PDFs are drawn page by page like photos.
// Pages are opened on this device and shown from memory (blob: URLs), never as plain files from the server.
// Pages the owner hid (NEXTSTEPS 7) stay out of sight, out of the download and out of printing; the button
// "n Seiten einblenden" under the letter shows them pale in their place. `editable` = "Ausblenden"/"Einblenden"
// on each page; not in "Bearbeiten", whose form saves the whole letter and would undo a change made meanwhile.
export async function renderOriginal(box: HTMLElement, letter: Letter, editable = true): Promise<void> {
  box.replaceChildren(h("p", { class: "muted" }, "Original wird geöffnet …"));
  let all: Page[];
  try {
    all = await loadPages(letter);
  } catch (err) {
    box.replaceChildren(h("p", { class: "error" }, "Original konnte nicht geöffnet werden: " + errorMessage(err)));
    return;
  }
  if (!box.isConnected || !session.isUnlocked()) return;
  releaseOriginal?.();
  const pages = all.filter(isVisualPage);
  const urls = new Map<Page, string>(pages.map((p) => [p, URL.createObjectURL(new Blob([p.bytes], { type: p.mime }))]));
  const views: PdfView[] = [];
  // free the memory once the page is left
  const cleanup = () => {
    views.forEach((v) => v.dispose());
    urls.forEach((u) => URL.revokeObjectURL(u));
    window.removeEventListener("hashchange", cleanup);
    if (releaseOriginal === cleanup) releaseOriginal = null;
  };
  window.addEventListener("hashchange", cleanup);
  releaseOriginal = cleanup;

  const title = letter.pub.title || "Brief";
  const safeTitle = title.replace(/[\/:*?"<>|]+/g, "").trim() || "Brief";

  // ---------- hidden pages ----------
  const id = letter.record.id;
  let hidden = new Set(letter.metaBroken ? [] : letter.meta.hidden_pages);
  const canToggle = editable && !letter.broken && !letter.metaBroken && !isTrashed(letter);
  const frames = new Map<string, { frame: HTMLElement; button: HTMLButtonElement | null }>();
  const stack = h("div", { class: "pages-stack" });
  let showing = false;
  const showToggle = h("button", { type: "button", class: "link-btn pages-hidden-toggle", onclick: () => { showing = !showing; refresh(); } });
  const refresh = () => {
    for (const [key, f] of frames) {
      f.frame.classList.toggle("page-hidden", hidden.has(key));
      if (f.button) f.button.textContent = hidden.has(key) ? "Einblenden" : "Ausblenden";
    }
    if (!hidden.size) showing = false;
    stack.classList.toggle("show-hidden", showing);
    showToggle.hidden = !hidden.size;
    showToggle.textContent = `${pagesWord(hidden.size)} ${showing ? "ausblenden" : "einblenden"}`;
  };
  // Something stays to be seen with this list of hidden pages: a shown page, a PDF not drawn yet, or a mail attachment.
  // `opened`: the letter's own PDFs were opened (ownPdfs), so each of their pages has its frame and counts by itself;
  // one that cannot be opened shows nothing. Before, a PDF not drawn yet counted as seen even with all its pages
  // hidden on another device (Prüfrunde 6).
  const visibleWith = (list: readonly string[], opened = false) =>
    [...frames].some(([k, f]) => !list.includes(k) && f.frame.isConnected) ||
    stack.querySelector(opened ? ".attachment-row" : ".pdf-pages:empty, .attachment-row") !== null;
  const othersVisible = (key: string) => visibleWith([...hidden, key]);
  const ownPdfs: PdfView[] = [];
  // One change after the other, each on the letter as it is now on the server.
  let saving: Promise<void> = Promise.resolve();
  const toggle = (key: string) => {
    saving = saving.then(async () => {
      const hide = !hidden.has(key);
      const lastPage = "Die letzte Seite bleibt sichtbar. Ganze Briefe kommen in den Papierkorb.";
      if (hide && !othersVisible(key)) {
        toast(lastPage);
        return;
      }
      try {
        if (hide) await Promise.all(ownPdfs.map((view) => view.open().catch(() => undefined)));
        const fresh = await getLetter(id);
        const list = setKey(fresh.meta.hidden_pages, key, hide);
        // Checked on the letter as it is now: another device may have hidden other pages meanwhile (Prüfrunde 5).
        if (hide && !visibleWith(list, true)) {
          hidden = new Set(fresh.meta.hidden_pages);
          refresh();
          toast(lastPage);
          return;
        }
        await saveLetter(fresh, fresh.pub, { ...fresh.meta, hidden_pages: list });
        hidden = new Set(list);
        refresh();
        toast(hide ? "Seite ausgeblendet" : "Seite eingeblendet");
      } catch (err) {
        toast(err instanceof ConflictError ? "Der Brief wurde inzwischen geändert. Bitte nochmal versuchen." : "Ging nicht: " + errorMessage(err));
      }
    });
  };
  // Mail attachments the owner opened stay open next time (10.12.2026), saved quietly in the letter. Not in
  // "Bearbeiten" or the Papierkorb (same reason as above): there an opened preview is only for now.
  const openAttachments = new Set(letter.metaBroken ? [] : letter.meta.open_attachments);
  const rememberOpen = (key: string, open: boolean) => {
    if (!canToggle) return;
    saving = saving.then(async () => {
      try {
        const fresh = await getLetter(id);
        if (fresh.meta.open_attachments.includes(key) === open) return;
        await saveLetter(fresh, fresh.pub, { ...fresh.meta, open_attachments: setKey(fresh.meta.open_attachments, key, open) });
      } catch (err) {
        toast(err instanceof ConflictError ? "Der Brief wurde inzwischen geändert. Bitte nochmal versuchen." : "Merken ging nicht: " + errorMessage(err));
      }
    });
  };
  // PC: "Ausblenden" shows while the mouse is over the page (styles.css). Phone: a tap on the page shows it
  // for a few seconds; a tap on another page moves it there, a second tap on the same page takes it away.
  const touch = window.matchMedia("(hover: none)").matches;
  let toolsOn: HTMLElement | null = null;
  let toolsTimer = 0;
  const showTools = (frame: HTMLElement) => {
    clearTimeout(toolsTimer);
    toolsOn?.classList.remove("tools");
    if (toolsOn === frame) { toolsOn = null; return; }
    toolsOn = frame;
    frame.classList.add("tools");
    toolsTimer = window.setTimeout(() => { frame.classList.remove("tools"); if (toolsOn === frame) toolsOn = null; }, 4000);
  };
  const framed = (el: HTMLElement, stored: number, n: number): HTMLElement => {
    const key = pageKey(stored, n);
    const button = canToggle
      ? (h("button", { type: "button", class: "page-toggle", onclick: (ev: Event) => { ev.stopPropagation(); toggle(key); } }) as HTMLButtonElement)
      : null;
    const frame = h("div", { class: "page-frame" }, el, button);
    if (button && touch) frame.addEventListener("click", () => showTools(frame));
    frames.set(key, { frame, button });
    frame.classList.toggle("page-hidden", hidden.has(key));
    if (button) button.textContent = hidden.has(key) ? "Einblenden" : "Ausblenden";
    return frame;
  };

  // Always one PDF, no matter whether the letter consists of photos, PDFs or both. Hidden pages stay out.
  // A letter that is exactly one PDF with nothing hidden comes out as the original file, unchanged
  // (12.12.2026): a PDF built anew would drop embedded files (e-invoices) and digital signatures.
  let downloading = false;
  const download = async () => {
    if (downloading) return;
    const only = all.length === 1 ? all[0] : undefined;
    if (only && !only.blocked && only.mime === "application/pdf" && !hidden.size) {
      downloadBlob(new Blob([only.bytes], { type: "application/pdf" }), `${safeTitle}.pdf`);
      return;
    }
    downloading = true;
    try {
      const { buildPdf } = await import("../pdfexport");
      const keys = [...hidden];
      const shown = pages.filter((p) => !(isHideablePage(p) && p.mime !== "application/pdf" && hidden.has(pageKey(p.stored!, 1))));
      const skips = shown.map((p) => (isHideablePage(p) && p.mime === "application/pdf" ? hiddenIndices(keys, p.stored!) : []));
      const { blob, failed } = await buildPdf(shown.map((p) => urls.get(p)!), shown.map((p, i) => `seite${i + 1}${EXT[p.mime] ?? ".jpg"}`), title, skips);
      downloadBlob(blob, `${safeTitle}.pdf`);
      if (failed) toast(failed === 1 ? "Ein Teil fehlt in der PDF (beschädigt)." : `${failed} Teile fehlen in der PDF (beschädigt).`);
    } catch (err) {
      toast("Herunterladen fehlgeschlagen: " + errorMessage(err));
    } finally {
      downloading = false;
    }
  };

  // PDF pages are drawn only near the screen (B1): for printing, every page first gets a picture of its own.
  // A PDF that cannot be opened stays out and the rest is printed (Prüfrunde 5).
  let printing = false;
  const print = async () => {
    if (printing) return;
    printing = true;
    const slow = window.setTimeout(() => toast("Druck wird vorbereitet …"), 800);
    try {
      const results = await Promise.allSettled(views.map((v) => v.preparePrint()));
      clearTimeout(slow);
      if (!box.isConnected || !session.isUnlocked()) return;
      const failed = results.filter((r) => r.status === "rejected").length;
      if (failed) toast(failed === 1 ? "Ein PDF fehlt im Ausdruck (beschädigt)." : `${failed} PDFs fehlen im Ausdruck (beschädigt).`);
      window.print();
    } finally {
      clearTimeout(slow);
      printing = false;
    }
  };

  // ---------- Vollbild (NEXTSTEPS 4) ----------
  // Where each file's pages sit on this page: a PDF's canvases inside its container, a picture itself.
  const placed = new Map<Page, HTMLElement>();
  /** Opens at the page the owner has in front of him: the one that takes the most room on screen now. */
  const fullView = async () => {
    const { openFullView } = await import("./fullview");
    const sources: FullSource[] = [];
    let start = { source: 0, n: 1 };
    let most = 0;
    const view = stack.getBoundingClientRect();
    const seen = (el: Element) => {
      const r = el.getBoundingClientRect();
      return Math.max(0, Math.min(r.bottom, view.bottom, window.innerHeight) - Math.max(r.top, view.top, 0));
    };
    for (const p of all) {
      const place = placed.get(p);
      if (p.blocked || !isVisualPage(p) || !place) continue;
      const own = isHideablePage(p);
      const pdf = p.mime === "application/pdf";
      if (own && !pdf && hidden.has(pageKey(p.stored!, 1))) continue;
      const source = sources.length;
      sources.push({
        bytes: p.bytes, mime: p.mime,
        skip: own && pdf ? hiddenIndices([...hidden], p.stored!).map((i) => i + 1) : [],
        frames: (n) => frameList(p, n),
      });
      const spots = pdf ? [...place.querySelectorAll<HTMLElement>("canvas.page-img[data-page]")] : [place];
      for (const el of spots) {
        const room = seen(el);
        if (room > most) { most = room; start = { source, n: Number(el.dataset.page ?? 1) }; }
      }
    }
    if (sources.length) openFullView(sources, start);
  };

  // Phone: the three as symbols only (styles.css), so they keep to one row next to "Original"
  const barButton = (name: string, label: string, onclick: () => void) =>
    h("button", { type: "button", class: "secondary", title: label, "aria-label": label, onclick }, icon(name), h("span", {}, label));
  box.replaceChildren(
    h(
      "div",
      { class: "original-bar" },
      h("span", { class: "muted" }, "Original"),
      pages.length
        ? h(
            "div",
            { class: "original-actions" },
            barButton("fullscreen", "Vollbild", () => void fullView()),
            barButton("download", "Herunterladen", () => void download()),
            barButton("print", "Drucken", () => void print())
          )
        : null
    ),
    stack
  );

  // Schwärzen: the boxes of a confidential letter as red frames over the original, which stays readable underneath.
  const redactions = isConfidential(letter) && !letter.metaBroken ? letter.meta.redactions : [];
  // ... and the blacked-out passages of a mail text (Schritt 5), around the words where Vaulty drew them
  const passages = isConfidential(letter) && !letter.metaBroken ? letter.meta.redacted_text : [];
  const frameList = (p: Page, n: number) => [
    ...(p.stored === undefined ? [] : boxesOn(redactions, redactionPage(p.stored, partOf(all, p), n))),
    ...(p.mailLayout ? passageFrames(p.mailLayout, n, passages) : []),
  ];
  const marked = (el: HTMLElement, p: Page, n: number): HTMLElement => {
    const list = frameList(p, n);
    if (!list.length) return el;
    return h("div", { class: "redact-wrap" }, el, ...list.map((b) => {
      const frame = h("div", { class: "redact-box" });
      // set one by one: a style attribute would be refused by the page's security rules (CSP)
      Object.assign(frame.style, { left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` });
      return frame;
    }));
  };
  // position of each part inside its stored file (a mail opens into its text and attachments)
  let part = 0;
  let lastOwn: HTMLElement | null = null;
  for (let i = 0; i < all.length; i++) {
    const p = all[i];
    part = i > 0 && p.stored !== undefined && p.stored === all[i - 1].stored ? part + 1 : 0;
    if (p.blocked) {
      stack.append(h("div", { class: "notice error-box" }, h("span", {}, `Seite ${i + 1}: ${p.blocked}`)));
      continue;
    }
    if (p.mailBody) stack.append(h("h3", { class: "attachment-label" }, "Mail"));
    // a mail attachment's PDF or image goes into its collapsed preview; letter pages stay in the stack
    const visual = p.filename && isVisualPage(p) ? h("div", { class: "attachment-visual" }) : undefined;
    if (p.filename) {
      const key = attachmentKey(p.stored ?? i, part);
      const { row, preview } = attachmentHeading(p, visual, openAttachments.has(key), (open) => rememberOpen(key, open));
      stack.append(row);
      if (preview) stack.append(preview);
    }
    const place = visual ?? stack;
    // the letter's own pages and the mail text get "Ausblenden"; attachments do not
    const own = isHideablePage(p);
    if (p.mime === "application/pdf") {
      const target = h("div", { class: "pdf-pages" });
      place.append(target);
      placed.set(p, target);
      const view = renderPdfPages(urls.get(p)!, target, (err) =>
        place.append(h("p", { class: "error" }, "PDF konnte nicht angezeigt werden: " + errorMessage(err))),
        (canvas, n) => {
          const el = marked(canvas, p, n);
          return own ? framed(el, p.stored!, n) : el;
        });
      views.push(view);
      if (own) {
        lastOwn = target;
        ownPdfs.push(view);
      }
    } else if (isVisualPage(p)) {
      const picture = h("img", { class: "page-img", src: urls.get(p)!, alt: `Seite ${i + 1}` });
      placed.set(p, picture);
      const img = marked(picture, p, 1);
      const el = own ? framed(img, p.stored!, 1) : img;
      place.append(el);
      if (own) lastOwn = el;
    }
  }
  // "n Seiten einblenden" right under the last page that can be hidden: for a mail under its text, above the
  // attachments (wish of the owner, 10.12.2026)
  if (lastOwn) lastOwn.after(showToggle);
  else stack.append(showToggle);
  refresh();
}
