import { pb, runSetup, requestPasswordReset } from "../api";
import { h, mount, errorMessage, authLogo } from "../ui";

// Shown once, while no account exists yet.
export function renderSetup(root: HTMLElement, onDone: () => void): void {
  const email = h("input", { type: "email", autocomplete: "username", required: true });
  const password = h("input", { type: "password", autocomplete: "new-password", required: true, minlength: 10 });
  const repeat = h("input", { type: "password", autocomplete: "new-password", required: true });
  const error = h("p", { class: "error", hidden: true });
  const button = h("button", { type: "submit", class: "primary wide" }, "Konto anlegen");

  const form = h(
    "form",
    { class: "auth-card" },
    authLogo(),
    h("h1", {}, "Willkommen bei Vaulty"),
    h("p", { class: "muted" }, "Leg einmal dein Konto an. Danach kann sich niemand mehr registrieren."),
    h("label", {}, "E-Mail", email),
    h("label", {}, "Passwort (mindestens 10 Zeichen)", password),
    h("label", {}, "Passwort wiederholen", repeat),
    error,
    button
  );

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    error.hidden = true;
    if (password.value !== repeat.value) {
      error.textContent = "Die Passwörter sind nicht gleich.";
      error.hidden = false;
      return;
    }
    button.disabled = true;
    try {
      await runSetup(email.value.trim(), password.value);
      onDone();
    } catch (err) {
      error.textContent = errorMessage(err);
      error.hidden = false;
      button.disabled = false;
    }
  });

  mount(root, h("main", { class: "auth" }, form));
  email.focus();
}

export function renderLogin(root: HTMLElement, onDone: () => void): void {
  const email = h("input", { type: "email", name: "email", autocomplete: "username", required: true });
  const password = h("input", { type: "password", name: "password", autocomplete: "current-password", required: true });
  const error = h("p", { class: "error", hidden: true });
  const button = h("button", { type: "submit", class: "primary wide" }, "Anmelden");
  const forgot = h("button", { type: "button", class: "link-btn" }, "Passwort vergessen?");
  forgot.addEventListener("click", () => renderForgotPassword(root, email.value.trim(), () => renderLogin(root, onDone)));

  const form = h(
    "form",
    { class: "auth-card" },
    authLogo(),
    h("h1", {}, "Anmelden"),
    h("label", {}, "E-Mail", email),
    h("label", {}, "Passwort", password),
    error,
    button,
    forgot
  );

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    error.hidden = true;
    button.disabled = true;
    try {
      await pb.collection("users").authWithPassword(email.value.trim(), password.value);
      onDone();
    } catch {
      error.textContent = "E-Mail oder Passwort stimmt nicht.";
      error.hidden = false;
      button.disabled = false;
    }
  });

  mount(root, h("main", { class: "auth" }, form));
  email.focus();
}

// "Passwort vergessen?": PocketBase mails a link to the login address (same answer whether the
// address exists or not). The link leads to views/konto-links.ts.
function renderForgotPassword(root: HTMLElement, address: string, back: () => void): void {
  const email = h("input", { type: "email", name: "email", autocomplete: "username", required: true, value: address });
  const info = h("p", { class: "small", hidden: true });
  const button = h("button", { type: "submit", class: "primary wide" }, "Link schicken");
  const cancel = h("button", { type: "button", class: "link-btn" }, "Zurück zur Anmeldung");
  cancel.addEventListener("click", back);

  const form = h(
    "form",
    { class: "auth-card" },
    authLogo(),
    h("h1", {}, "Passwort vergessen"),
    h("p", { class: "muted small" }, "Du bekommst einen Link an deine Anmeldeadresse. Damit legst du ein neues Passwort fest."),
    h("label", {}, "E-Mail", email),
    info,
    button,
    cancel
  );
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    button.disabled = true;
    info.hidden = false;
    info.className = "small";
    try {
      await requestPasswordReset(email.value.trim());
      info.textContent = "Falls es ein Konto mit dieser Adresse gibt, kommt gleich eine Mail. Der Link gilt 30 Minuten.";
    } catch (err) {
      info.className = "small error";
      info.textContent = "Ging nicht: " + errorMessage(err);
      button.disabled = false;
    }
  });
  mount(root, h("main", { class: "auth" }, form));
  email.focus();
}
