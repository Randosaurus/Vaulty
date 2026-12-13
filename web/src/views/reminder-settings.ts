import { getVault, pb, saveReminderSettings, type ReminderSettingsChange } from "../api";
import { errorMessage, h, setToggleButton } from "../ui";
import { mailAddressList } from "./mail-address-list";
import { reminderDays } from "./reminder-days";

const EMAIL = /^[^@\s\x00-\x1f\x7f]+@[^@\s\x00-\x1f\x7f]+\.[^@\s\x00-\x1f\x7f]+$/;

function nextTuev(created: string): string {
  const setup = new Date(created.replace(" ", "T"));
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const next = new Date(setup.getFullYear() + 1, setup.getMonth(), setup.getDate());
  while (next < today) next.setFullYear(next.getFullYear() + 1);
  return next.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
}

export async function showReminderSettings(box: HTMLElement, toggle: HTMLButtonElement): Promise<void> {
  try {
    const stored = await getVault();
    if (!stored) throw new Error("Tresor nicht geladen.");
    let vault = stored;
    // On only with at least one recipient: without one no deadline mail goes anywhere.
    const enabled = () => !vault.deadline_reminders_paused && (vault.deadline_reminder_recipients?.length ?? 0) > 0;
    const save = async (change: ReminderSettingsChange) => {
      vault = await saveReminderSettings(vault, change);
      setToggleButton(toggle, enabled());
    };
    const loginAddress = String(pb.authStore.record?.email ?? "");
    const addresses = mailAddressList({
      addresses: vault.deadline_reminder_recipients ?? [],
      savedLabel: "Gespeicherte Empfängeradresse",
      draftLabel: "Neue Empfängeradresse",
      pattern: EMAIL,
      save: (recipients) => save({
        deadline_reminder_recipients: recipients,
        ...(recipients.length === 0 ? { deadline_reminders_paused: true } : {}),
      }),
    });
    const timing = reminderDays(vault.deadline_reminder_days ?? [14, 3, 0], addresses.schedule,
      (days) => save({ deadline_reminder_days: days }));
    setToggleButton(toggle, enabled());
    toggle.disabled = false;
    toggle.addEventListener("click", () => {
      const turnOn = !enabled();
      addresses.schedule(async () => {
        if (enabled() === turnOn) return;
        if (turnOn) {
          const needsAddress = addresses.addresses().length === 0;
          const first = needsAddress ? addresses.readDraft() : undefined;
          if ((needsAddress && !first) || !timing.requireDay()) return;
          await save({
            deadline_reminders_paused: false,
            ...(first ? { deadline_reminder_recipients: [first] } : {}),
          });
          if (first) addresses.appendDraft(first);
        } else {
          await save({ deadline_reminders_paused: true });
        }
      });
    });
    box.replaceChildren(
      h("h3", {}, "Wann soll Vaulty dich erinnern?"),
      h("p", { class: "muted small" }, "Du kannst bis zu fünf Erinnerungen festlegen."),
      timing.element,
      h("h3", {}, "Empfängeradressen"),
      h("p", { class: "muted small" }, "Jede Adresse bekommt eine eigene Sammelmail."),
      addresses.element,
      h("p", { class: "muted small" }, `Nächster jährlicher Vaulty-TÜV am ${nextTuev(vault.created)} an deine Anmeldeadresse${loginAddress ? ` (${loginAddress})` : ""}.`)
    );
  } catch (err) {
    box.replaceChildren(h("p", { class: "muted" }, "Fristerinnerungen gerade nicht verfügbar. " + errorMessage(err)));
  }
}
