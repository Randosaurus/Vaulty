// Pages behind the mail links: #/adresse/<token>/<check> (new login address) and #/passwort/<token>/<check>
// (Passwort vergessen); <check> is the random value only the mail has (Prüfrunde 6). They work without being
// logged in; afterwards the user logs in anew, because PocketBase ends all logins on both changes.

import { ClientResponseError } from "pocketbase";
import { pb, confirmEmailChange, confirmPasswordReset } from "../api";
import * as session from "../session";
import { h, mount, errorMessage, authLogo } from "../ui";

export type AccountLink = { kind: "adresse" | "passwort"; token: string; check: string };

/** A link from a mail sent before the random value existed has none: the server then refuses it as no longer valid. */
export function accountLinkFromHash(hash: string): AccountLink | null {
  const m = hash.replace(/^#/, "").match(/^\/(adresse|passwort)\/([A-Za-z0-9._-]+)(?:\/([A-Za-z0-9]+))?$/);
  return m ? { kind: m[1] as AccountLink["kind"], token: m[2], check: m[3] ?? "" } : null;
}

/** Addresses stand in the link's token (PocketBase puts them there); only for display and password managers. */
function emailFromToken(token: string, claim: "email" | "newEmail"): string {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part), (c) => c.charCodeAt(0))));
    return typeof claims[claim] === "string" ? claims[claim] : "";
  } catch {
    return "";
  }
}
const newEmailFromToken = (token: string) => emailFromToken(token, "newEmail");

/** Invisible login name next to a new password: without it password managers do not know which entry to update. */
export function usernameForManager(email: string): HTMLInputElement {
  return h("input", { type: "email", name: "username", autocomplete: "username", value: email, readonly: true, tabindex: "-1", "aria-hidden": "true", class: "for-manager" });
}

function linkError(err: unknown): string {
  const data = err instanceof ClientResponseError ? (err.response?.data ?? {}) : {};
  if (data.token) return "Der Link ist abgelaufen oder wurde schon benutzt. Fordere bitte einen neuen an.";
  if (data.password) return "Das Passwort stimmt nicht.";
  return errorMessage(err);
}

function card(title: string, ...children: (HTMLElement | null)[]): HTMLFormElement {
  return h("form", { class: "auth-card" }, authLogo(), h("h1", {}, title), ...children.filter((c): c is HTMLElement => !!c));
}

function finished(root: HTMLElement, title: string, text: string, onDone: () => void): void {
  // Old logins are invalid now: start clean at the login page.
  session.lock();
  pb.authStore.clear();
  const back = h("button", { type: "button", class: "primary wide" }, "Zur Anmeldung");
  back.addEventListener("click", onDone);
  mount(root, h("main", { class: "auth" }, card(title, h("p", {}, text), back)));
}

export function renderAccountLink(root: HTMLElement, link: AccountLink, onDone: () => void): void {
  const error = h("p", { class: "error", hidden: true });
  const fail = (err: unknown, button: HTMLButtonElement) => {
    error.textContent = linkError(err);
    error.hidden = false;
    button.disabled = false;
  };

  if (link.kind === "adresse") {
    const newEmail = newEmailFromToken(link.token);
    const password = h("input", { type: "password", autocomplete: "current-password", required: true });
    const button = h("button", { type: "submit", class: "primary wide" }, "Bestätigen");
    const form = card(
      "Neue Anmeldeadresse",
      h("p", {}, newEmail ? `Neue Adresse: ${newEmail}` : "Bestätige die neue Anmeldeadresse."),
      usernameForManager(emailFromToken(link.token, "email")),
      h("label", {}, "Dein Passwort", password),
      error,
      button
    );
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      error.hidden = true;
      button.disabled = true;
      try {
        await confirmEmailChange(link.token, link.check, password.value);
        finished(root, "Adresse geändert",
          `Melde dich ab jetzt mit ${newEmail || "der neuen Adresse"} an.`, onDone);
      } catch (err) {
        fail(err, button);
      }
    });
    mount(root, h("main", { class: "auth" }, form));
    password.focus();
    return;
  }

  const pw = h("input", { type: "password", autocomplete: "new-password", minlength: 10, required: true });
  const pw2 = h("input", { type: "password", autocomplete: "new-password", minlength: 10, required: true });
  const button = h("button", { type: "submit", class: "primary wide" }, "Passwort speichern");
  const form = card(
    "Neues Passwort",
    usernameForManager(emailFromToken(link.token, "email")),
    h("label", {}, "Neues Passwort (mindestens 10 Zeichen)", pw),
    h("label", {}, "Neues Passwort wiederholen", pw2),
    error,
    button
  );
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    error.hidden = false;
    if (pw.value.length < 10) return void (error.textContent = "Das Passwort braucht mindestens 10 Zeichen.");
    if (pw.value !== pw2.value) return void (error.textContent = "Die beiden Passwörter sind nicht gleich.");
    error.hidden = true;
    button.disabled = true;
    try {
      await confirmPasswordReset(link.token, link.check, pw.value);
      finished(root, "Passwort gespeichert",
        "Melde dich jetzt mit dem neuen Passwort an. Den Tresor öffnest du danach wie gewohnt mit Face ID, Windows Hello oder dem Notfallcode.", onDone);
    } catch (err) {
      fail(err, button);
    }
  });
  mount(root, h("main", { class: "auth" }, form));
  pw.focus();
}
