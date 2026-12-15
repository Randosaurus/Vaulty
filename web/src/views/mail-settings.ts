import { pb, getVault, getMailQueue, saveMailRecipient, type VaultRecord } from "../api";
import { icon } from "../icons";
import * as session from "../session";
import { copyText, errorMessage, h, setToggleButton, toast } from "../ui";
import { cleanSplitWord, MAX_SPLIT_WORD } from "../mail-split";
import { openSecretWord, openSplitWord, storeSecretWord, storeSplitWord } from "../mail-split-store";
import { mailAddressList } from "./mail-address-list";

const EMAIL = /^[a-z0-9._+%-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

/** The two words in the subject: SPLIT (NEXTSTEPS 9) and the one for confidential mails (Schwärzen, Schritt 5). */
const KEYWORDS = {
  split: {
    title: "Einzelablage Anhänge",
    label: "Stichwort für die Einzelablage der Anhänge",
    off: "Gespeichert. Mails werden nicht mehr aufgeteilt.",
    open: openSplitWord,
    store: storeSplitWord,
    help: () => [
      "Steht dieses Stichwort (exakte Schreibweise) im Betreff, wird jeder Dateianhang als einzelner Brief abgelegt. " +
      "Bilder werden weiterhin zusammengefasst. Die Mail selbst wird in diesem Fall ", h("strong", {}, "nicht"), " gespeichert."],
  },
  secret: {
    title: "Streng vertrauliche Mails",
    label: "Stichwort für streng vertrauliche Mails",
    off: "Gespeichert. Mails werden nicht mehr als streng vertraulich abgelegt.",
    open: openSecretWord,
    store: storeSecretWord,
    help: () => [
      "Steht dieses Stichwort (exakte Schreibweise) im Betreff, wird die Mail als streng vertraulich abgelegt: " +
      "Die KI liest sie erst, wenn du die geheimen Stellen im Mailtext und in den Anhängen geschwärzt hast."],
  },
};

/**
 * "Stichwort im Betreff": saves by itself after a short pause, in the same queue as the sender addresses, so all
 * of them always change the vault as it is now.
 */
async function keywordField(
  kind: keyof typeof KEYWORDS,
  current: () => VaultRecord,
  update: (vault: VaultRecord) => void,
  schedule: (operation: () => Promise<void>) => void
): Promise<HTMLElement> {
  const words = KEYWORDS[kind];
  let saved: string;
  try {
    saved = await words.open(current());
  } catch {
    return h("div", {}, h("h3", {}, words.title),
      h("p", { class: "small error" }, "Das gespeicherte Stichwort lässt sich nicht öffnen. Neu laden oder später erneut versuchen."));
  }
  const input = h("input", {
    type: "text", value: saved, maxlength: MAX_SPLIT_WORD, autocomplete: "off", autocapitalize: "off", spellcheck: "false",
    "aria-label": words.label, placeholder: "aus",
  }) as HTMLInputElement;
  const status = h("p", { class: "muted small" });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    clearTimeout(timer);
    timer = undefined;
    const { word, error } = cleanSplitWord(input.value);
    if (error) {
      status.className = "small error";
      status.textContent = error;
      return;
    }
    if (word === saved) {
      status.className = "muted small";
      status.textContent = "";
      return;
    }
    status.className = "muted small";
    status.textContent = "Wird gespeichert …";
    schedule(async () => {
      try {
        update(await words.store(current(), word));
        saved = word;
        status.textContent = word ? "Gespeichert." : words.off;
      } catch (err) {
        status.className = "small error";
        status.textContent = "Nicht gespeichert: " + errorMessage(err);
      }
    });
  };
  input.addEventListener("input", () => {
    status.className = "muted small";
    status.textContent = "Ungespeichert …";
    clearTimeout(timer);
    timer = setTimeout(save, 1000);
  });
  input.addEventListener("blur", save);
  // An invisible copy of the "Hinzufügen" button keeps the field as wide as the address fields above (11.12.2026).
  const spacer = h("button", { type: "button", class: "secondary add-button split-spacer", tabindex: -1, "aria-hidden": "true" },
    icon("plus"), h("span", {}, "Hinzufügen"));
  return h("div", { class: "split-word" },
    h("h3", {}, words.title),
    h("div", { class: "mail-address-row" }, input, spacer),
    status,
    h("p", { class: "muted small" }, ...words.help()));
}

export async function showMailSettings(box: HTMLElement, toggle: HTMLButtonElement): Promise<void> {
  try {
    const [stored, queue] = await Promise.all([getVault(), getMailQueue()]);
    if (!stored || !queue.address) {
      box.replaceChildren(h("p", { class: "muted" }, "Das Postfach ist auf dem Server noch nicht eingerichtet."));
      return;
    }

    let vault = stored;
    const recipient = session.getMailKeys().recipient;
    const enabled = () => vault.mail_recipient === recipient;
    const save = async (senders: string[], nextRecipient = senders.length ? vault.mail_recipient ?? "" : "") => {
      vault = await saveMailRecipient(vault, nextRecipient, senders);
      setToggleButton(toggle, enabled());
    };
    const addresses = vault.mail_senders ?? (vault.mail_sender ? [vault.mail_sender] : []);
    const senders = mailAddressList({
      addresses,
      initialDraft: !addresses.length ? String(pb.authStore.record?.email ?? "") : "",
      savedLabel: "Gespeicherte Absenderadresse",
      draftLabel: "Neue Absenderadresse",
      pattern: EMAIL,
      save,
    });
    setToggleButton(toggle, enabled());
    toggle.disabled = false;
    toggle.addEventListener("click", () => {
      const turnOn = !enabled();
      senders.schedule(async () => {
        if (enabled() === turnOn) return;
        const existing = senders.addresses();
        if (!turnOn) {
          await save(existing, "");
          return;
        }
        const first = existing.length ? undefined : senders.readDraft();
        if (!existing.length && !first) return;
        if (!confirm("Mail-Import einschalten? Vaulty übernimmt nur signierte Mails von erlaubten Absendern und entfernt sie nach verschlüsselter Ablage aus dem Postfach.")) return;
        await save(first ? [first] : existing, recipient);
        if (first) senders.appendDraft(first);
      });
    });
    const copyAddress = h("button", {
      type: "button", class: "icon-only", "aria-label": "Tresor-Adresse kopieren", title: "Tresor-Adresse kopieren",
      onclick: async () => toast((await copyText(queue.address)) ? "Tresor-Adresse kopiert" : "Kopieren ging nicht"),
    }, icon("copy", 16));
    box.replaceChildren(
      h("div", { class: "mail-import-address" }, h("span", { class: "mail-import-label" }, "Tresor-Adresse:"), h("span", { class: "muted" }, queue.address), copyAddress),
      h("h3", {}, "Erlaubte Absenderadressen"),
      senders.element,
      h("p", { class: "muted small" }, "Vaulty übernimmt signierte Mails von diesen Absendern, wenn deine Tresor-Adresse im An-Feld steht."),
      await keywordField("split", () => vault, (next) => { vault = next; }, senders.schedule),
      await keywordField("secret", () => vault, (next) => { vault = next; }, senders.schedule)
    );
  } catch {
    box.replaceChildren(h("p", { class: "muted" }, "Mail-Import gerade nicht verfügbar."));
  }
}
