// Tiny DOM helper. Text always goes through textContent, never innerHTML.

import { icon } from "./icons";
import { isUnlocked, onLock } from "./session";

type Child = Node | string | number | null | undefined | false;
type Attrs = Record<string, string | number | boolean | null | undefined | EventListener>;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith("on") && typeof value === "function") {
      el.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    } else if (key === "class") {
      el.className = String(value);
    } else {
      el.setAttribute(key, value === true ? "" : String(value));
    }
  }
  appendAll(el, children);
  return el;
}

function appendAll(el: Element, children: (Child | Child[])[]): void {
  for (const child of children) {
    if (Array.isArray(child)) appendAll(el, child);
    else if (child !== null && child !== undefined && child !== false) {
      el.append(child instanceof Node ? child : String(child));
    }
  }
}

export function mount(root: HTMLElement, ...children: Child[]): void {
  root.replaceChildren();
  appendAll(root, children);
}

/**
 * For screens with Tresor content: drawn only while the Tresor is open. An answer that arrives
 * after the automatic lock must not bring a letter back onto the lock screen.
 */
export function mountOpen(root: HTMLElement, ...children: Child[]): void {
  if (isUnlocked()) mount(root, ...children);
}

export function vaultHomeLink(className = ""): HTMLAnchorElement {
  return h("a", { class: `brand brand-link ${className}`.trim(), href: "#/", "aria-label": "Vaulty Startseite" },
    ...brandLogo());
}

/** The Vaulty logo for the top bar: the full wordmark on a computer, only the mark on a phone (CSS). */
export function brandLogo(): HTMLElement[] {
  return [h("span", { class: "brand-logo", "aria-hidden": "true" }), h("span", { class: "brand-mark", "aria-hidden": "true" })];
}

/** The wordmark above the login, unlock and password forms. */
export function authLogo(): HTMLElement {
  return h("div", { class: "auth-logo" }, h("span", { class: "brand-logo", role: "img", "aria-label": "Vaulty" }));
}

export function setToggleButton(button: HTMLButtonElement, enabled: boolean): void {
  button.textContent = enabled ? "Ausschalten" : "Einschalten";
  button.classList.toggle("danger", enabled);
}

export function deleteButton(label: string, onClick?: () => void, text = "Löschen"): HTMLButtonElement {
  return h("button", {
    type: "button", class: "secondary danger delete-button", "aria-label": label, onclick: onClick,
  }, icon("trash"), h("span", {}, text));
}

export function toast(message: string): void {
  const el = h("div", { class: "toast", role: "status" }, message);
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add("show"));
  setTimeout(() => {
    el.classList.remove("show");
    setTimeout(() => el.remove(), 300);
  }, 3400);
}

/**
 * A hint that stays at the bottom until it is closed or one of its buttons is used (unlike toast).
 * One per `id`: showing it again replaces the old one. Gone when the Tresor locks.
 */
export function notice(id: string, message: string, actions: { label: string; run: () => void }[] = []): void {
  closeNotice(id);
  const box: HTMLElement = h("div", { class: "float-notice", role: "status", "data-notice": id },
    h("p", {}, message),
    h("div", { class: "float-notice-actions" },
      ...actions.map(({ label, run }) => h("button", { type: "button", class: "secondary", onclick: () => { box.remove(); run(); } }, label)),
      h("button", { type: "button", class: "secondary", onclick: () => box.remove() }, "Schließen")));
  document.body.append(box);
}

onLock(() => document.querySelectorAll("[data-notice]").forEach((el) => el.remove()));

export function closeNotice(id: string): void {
  document.querySelectorAll(`[data-notice="${id}"]`).forEach((el) => el.remove());
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall back below
  }
  // Fallback for plain http (e.g. phone in the home network)
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "-1000px";
  document.body.append(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

export const OUTDATED_TEXT = "Vaulty wurde aktualisiert. Bitte neu laden.";

/** A part of the app from an older version is gone from the server: Vaulty was updated while this tab was open. */
export function isOutdatedApp(err: unknown): boolean {
  const text = String((err as { message?: unknown })?.message ?? err ?? "");
  return /dynamically imported module|Importing a module script failed|Unable to preload CSS/i.test(text);
}

const showOutdated = () => notice("outdated", OUTDATED_TEXT, [{ label: "Neu laden", run: () => window.location.reload() }]);

// The same as a hint at the bottom, wherever Vaulty notices it first. Only for a part really missing: Vite reports
// here also any failure of the step right after a loaded part (import(…).then(…)), e.g. a PDF with a password
// (Prüfrunde 8); that is no update.
window.addEventListener("vite:preloadError", (ev) => {
  if (isOutdatedApp((ev as Event & { payload?: unknown }).payload)) showOutdated();
});

// The app part this tab started from; its name changes with every update (index-<hash>.js).
const ownEntry = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.getAttribute("src") ?? "";

/**
 * Asks the server once whether this tab still runs the Vaulty it serves now (Prüfrunde 5). An old tab no
 * longer finds the parts it loads later (reading, mail import): a letter would be stored as "Fehler" or read
 * without its PDF. Then this answers false and shows the hint "Bitte neu laden". When the server cannot be
 * asked, it answers true: the work itself then fails or succeeds as before.
 */
export function appIsCurrent(fresh = false): Promise<boolean> {
  // One question for a whole round of letters; an outdated tab stays outdated. `fresh` asks again anyway
  // (after a failure: the update may have come just now).
  if (!lastAnswer || (lastAnswer.current && (fresh || Date.now() - lastAnswer.at > CURRENT_FOR))) {
    const asking = askServer();
    lastAnswer = { at: Date.now(), current: true, asking };
    void asking.then((current) => { if (lastAnswer?.asking === asking) lastAnswer.current = current; });
  }
  // The hint again at every refused try: closed by mistake, it would leave nothing to say why nothing happens.
  return lastAnswer.asking.then((current) => {
    if (!current) showOutdated();
    return current;
  });
}
const CURRENT_FOR = 60_000;
let lastAnswer: { at: number; current: boolean; asking: Promise<boolean> } | null = null;

/** This tab already found out that it is outdated: nothing more to try until it is reloaded. */
export const knownOutdated = (): boolean => lastAnswer?.current === false;

async function askServer(): Promise<boolean> {
  if (!ownEntry) return true;
  try {
    const res = await fetch("/", { cache: "no-store" });
    if (!res.ok) return true;
    return (await res.text()).includes(`src="${ownEntry}"`);
  } catch {
    return true;
  }
}

export function errorMessage(err: unknown): string {
  if (isOutdatedApp(err)) return OUTDATED_TEXT;
  const e = err as { response?: { message?: string }; message?: string; status?: number; isAbort?: boolean };
  // A request that never reached the server comes back with status 0 and an English stock text.
  if (e?.status === 0 && !e.isAbort) return "Keine Verbindung zum Server.";
  if (e?.status === 429) return "Server kurz überlastet, gleich nochmal versuchen.";
  // PocketBase's own check of the page files (at most 30 per letter, 25 MB each): its text is English.
  const data = (e?.response as { data?: Record<string, unknown> } | undefined)?.data;
  if (e?.status === 400 && data && "pages" in data) return "Nicht angenommen: höchstens 30 Seiten möglich, je 25 MB.";
  return e?.response?.message || e?.message || "Unbekannter Fehler";
}
