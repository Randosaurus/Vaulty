import * as session from "../session";
import { deleteButton, errorMessage, h, toast } from "../ui";
import { icon } from "../icons";

interface AddressListOptions {
  addresses: string[];
  initialDraft?: string;
  savedLabel: string;
  draftLabel: string;
  pattern: RegExp;
  save: (addresses: string[]) => Promise<void>;
}

export function mailAddressList(options: AddressListOptions) {
  const key = session.getDataKey();
  const list = h("div", { class: "mail-address-list" });
  const entries: { address: string; row: HTMLElement }[] = [];
  const draft = h("input", { type: "email", maxlength: 254, placeholder: "Mail-Adresse", value: options.initialDraft ?? "" });
  const draftNote = h("p", { class: "small error", id: "mail-address-note", role: "status", hidden: true });
  const add = h("button", { type: "button", class: "secondary add-button", "aria-label": "Adresse hinzufügen" }, icon("plus"), h("span", {}, "Hinzufügen"));
  const label = h("label", { class: "contact-field" },
    h("span", {}, options.draftLabel, h("span", { class: "required-star", "aria-hidden": "true" }, " *")), draft);
  const addresses = () => entries.map((entry) => entry.address);
  const canonical = (address: string) => address.toLowerCase().replace(/@googlemail\.com$/, "@gmail.com");
  const showRequired = () => { draft.required = entries.length === 0 && !draft.value.trim(); };

  let pending = Promise.resolve();
  const schedule = (operation: () => Promise<void>) => {
    pending = pending.then(async () => {
      if (session.isUnlocked() && session.getDataKey() === key) await operation();
    }).catch((err) => toast("Speichern fehlgeschlagen: " + errorMessage(err)));
  };
  function validate(address: string, previous?: string): string {
    if (!options.pattern.test(address) || address.length > 254) return "Bitte eine gültige Mail-Adresse eintragen.";
    if (entries.some((entry) => entry.address !== previous && canonical(entry.address) === canonical(address))) {
      return "Diese Adresse ist bereits eingetragen.";
    }
    return "";
  }

  function showDraftError(message: string): void {
    draftNote.textContent = message;
    draftNote.hidden = !message;
    if (message) {
      draft.setAttribute("aria-invalid", "true");
      draft.setAttribute("aria-describedby", draftNote.id);
      draft.focus();
    } else {
      draft.removeAttribute("aria-invalid");
      draft.removeAttribute("aria-describedby");
    }
  }
  function readDraft(): string | undefined {
    const address = draft.value.trim();
    const error = draft.validity.typeMismatch ? "Bitte eine gültige Mail-Adresse eintragen." : validate(address);
    if (error) {
      showDraftError(error);
      return;
    }
    return address;
  }

  function append(address: string): void {
    const input = h("input", {
      type: "email", maxlength: 254, placeholder: "Mail-Adresse", value: address, "aria-label": options.savedLabel,
    });
    const remove = deleteButton(`${address} löschen`);
    const note = h("p", { class: "small", role: "status", hidden: true });
    const row = h("div", { class: "mail-address-entry" }, h("div", { class: "mail-address-row contact-field" }, input, remove), note);
    const entry = { address, row };
    entries.push(entry);
    list.append(row);

    const showNote = (message: string, isError = false) => {
      note.textContent = message;
      note.hidden = !message;
      note.className = isError ? "small error" : "small muted";
      if (isError) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    };
    const change = () => {
      const value = input.value.trim();
      if (value === entry.address) return;
      schedule(async () => {
        if (!entries.includes(entry) || value !== input.value.trim() || value === entry.address) return;
        const error = input.validity.typeMismatch ? "Bitte eine gültige Mail-Adresse eintragen." : validate(value, entry.address);
        if (error) return showNote(error, true);
        showNote("Wird gespeichert …");
        try {
          await options.save(entries.map((item) => item === entry ? value : item.address));
          entry.address = value;
          remove.setAttribute("aria-label", `${value} löschen`);
          if (value === input.value.trim()) {
            input.value = value;
            showNote("Gespeichert");
          }
        } catch (err) {
          if (value === input.value.trim()) showNote("Nicht gespeichert: " + errorMessage(err), true);
        }
      });
    };
    input.addEventListener("input", () => showNote(""));
    input.addEventListener("blur", change);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") change();
    });
    remove.addEventListener("click", () => schedule(async () => {
      const index = entries.indexOf(entry);
      if (index < 0) return;
      await options.save(entries.filter((item) => item !== entry).map((item) => item.address));
      entries.splice(index, 1);
      entry.row.remove();
      showRequired();
    }));
  }
  const appendDraft = (address: string) => {
    append(address);
    if (draft.value.trim() === address) draft.value = "";
    showDraftError("");
    showRequired();
  };
  const addAddress = () => {
    const value = draft.value.trim();
    schedule(async () => {
      if (draft.value.trim() !== value) return;
      const address = readDraft();
      if (!address) return;
      await options.save([...addresses(), address]);
      appendDraft(address);
    });
  };
  add.addEventListener("click", addAddress);
  draft.addEventListener("input", () => {
    showDraftError("");
    showRequired();
  });
  draft.addEventListener("keydown", (event) => {
    if (event.key === "Enter") addAddress();
  });

  for (const address of options.addresses) append(address);
  showRequired();
  const element = h("div", { class: "mail-address-fields" }, list, h("div", { class: "mail-address-row" }, label, add), draftNote);
  return { element, addresses, readDraft, appendDraft, schedule };
}
