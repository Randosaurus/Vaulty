import { icon } from "../icons";
import { h, mountOpen, vaultHomeLink } from "../ui";

export const settingsHomePath = "/settings";

const groups = [
  {
    name: "Alltag",
    pages: [
      { id: "mail", path: "/settings/mail", label: "Mail-Import", icon: "mail" },
      { id: "reminders", path: "/settings/erinnerungen", label: "Fristerinnerungen", icon: "bell" },
      { id: "ai", path: "/settings/ki", label: "KI-Support (OpenAI)", icon: "sparkles" },
    ],
  },
  {
    name: "Konto und Sicherheit",
    pages: [
      { id: "account", path: "/settings/konto", label: "Konto", icon: "id" },
      { id: "devices", path: "/settings/geraete", label: "Freigeschaltete Geräte", icon: "devices" },
      { id: "backup", path: "/settings/backup", label: "Backup", icon: "box" },
      { id: "recovery", path: "/settings/notfallcode", label: "Notfallcode", icon: "key" },
      { id: "notfall", path: "/notfall", label: "Notfallmappe", icon: "folder-heart" },
    ],
  },
] as const;

type SettingsEntry = (typeof groups)[number]["pages"][number];
export type SettingsPage = SettingsEntry["id"];

const pages = groups.flatMap<SettingsEntry>((group) => group.pages);

export function settingsPageForPath(path: string): SettingsPage | undefined {
  return path === settingsHomePath ? "mail" : pages.find((page) => page.path === path)?.id;
}

export function mountSettings(
  root: HTMLElement, current: SettingsPage, panel: HTMLElement, openOnMobile = false, toggle?: HTMLButtonElement
): void {
  const page = pages.find((entry) => entry.id === current)!;
  const menuButton = h("button", {
    type: "button", class: "icon-only menu-btn",
    "aria-label": "Einstellungsmenü", "aria-expanded": "false", "aria-controls": "settings-menu",
  }, icon("menu", 22));
  const topbar = h(
    "header", { class: "topbar settings-topbar" },
    vaultHomeLink("settings-back"),
    menuButton,
    h("h1", { class: "page-title settings-mobile-title" }, "Einstellungen")
  );
  const sidebar = h(
    "nav", { id: "settings-menu", class: "sidebar settings-sidebar", "aria-label": "Einstellungsbereiche" },
    h("h1", { class: "settings-sidebar-title" }, "Einstellungen"),
    groups.map((group) => h(
      "div", { class: "settings-group" },
      h("p", { class: "settings-group-title" }, group.name),
      group.pages.map((entry) => h("a", {
        href: "#" + entry.path,
        class: entry.id === current ? "folder active" : "folder",
        "aria-current": entry.id === current ? "page" : null,
      }, icon(entry.icon), entry.label))
    )),
    h("a", { class: "folder settings-return", href: "#/" }, icon("home"), "Zum Tresor")
  );
  const backdrop = h("div", { class: "backdrop", "aria-hidden": "true" });
  const main = h("main", { class: toggle ? "content settings-main settings-with-action" : "content settings-main" },
    h("h2", {}, page.label), toggle, panel);
  const layout = h("div", { class: "layout settings-layout" }, sidebar, main, backdrop);
  const screen = h("div", {}, topbar, layout);

  const openMenu = (open: boolean) => {
    layout.classList.toggle("menu-open", open);
    menuButton.setAttribute("aria-expanded", String(open));
  };
  menuButton.addEventListener("click", () => {
    const open = !layout.classList.contains("menu-open");
    openMenu(open);
    if (open) sidebar.querySelector<HTMLElement>('[aria-current="page"]')?.focus({ preventScroll: true });
  });
  sidebar.addEventListener("click", (event) => {
    if (!layout.classList.contains("menu-open") || !(event.target instanceof Element) || !event.target.closest("a")) return;
    openMenu(false);
    menuButton.focus({ preventScroll: true });
  });
  backdrop.addEventListener("click", () => {
    openMenu(false);
    menuButton.focus({ preventScroll: true });
  });
  screen.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !layout.classList.contains("menu-open")) return;
    openMenu(false);
    menuButton.focus({ preventScroll: true });
  });
  screen.addEventListener("focusin", (event) => {
    if (event.target !== menuButton && event.target instanceof Node && !sidebar.contains(event.target)) openMenu(false);
  });

  mountOpen(root, screen);
  if (openOnMobile && getComputedStyle(menuButton).display !== "none") {
    openMenu(true);
    menuButton.focus({ preventScroll: true });
  }
}
