import "./styles.css";
import { ClientResponseError } from "pocketbase";
import { pb, confirmLogout, needsSetup, getVault, listDevices } from "./api";
import { renderSetup, renderLogin } from "./views/auth";
import { renderHome, refreshHome } from "./views/home";
import { renderAdd } from "./views/add";
import { renderDetail } from "./views/detail";
import { renderEdit } from "./views/edit";
import { renderVaultSetup, renderUnlock } from "./views/vault";
import { renderSettings } from "./views/settings";
import { settingsHomePath, settingsPageForPath } from "./views/settings-layout";
import { renderNotfall } from "./views/notfall";
import { renderApprove, renderReceive, pairingFromHash } from "./views/freigabe";
import { afterOpening } from "./mappe";
import { accountLinkFromHash, renderAccountLink } from "./views/konto-links";
import * as session from "./session";
import { h, mount, toast, errorMessage } from "./ui";

const root = document.getElementById("app")!;

function route(): void {
  document.body.classList.remove("menu-open");
  window.scrollTo(0, 0);
  const path = window.location.hash.replace(/^#/, "") || "/";
  const settingsPage = settingsPageForPath(path);
  let m: RegExpMatchArray | null;
  const pairing = pairingFromHash(path);
  if (pairing) void (pairing.kind === "freigabe" ? renderApprove : renderReceive)(root, pairing.id, pairing.key, leavePairing);
  else if (path === "/add") renderAdd(root);
  else if (path === "/notfall/mappe") void renderNotfall(root, "packet"); // straight to the list (letter button "In Notfallmappe")
  else if (settingsPage === "notfall") void renderNotfall(root);
  else if (settingsPage) renderSettings(root, settingsPage, path === settingsHomePath);
  else if ((m = path.match(/^\/doc\/([a-z0-9]+)\/edit$/))) void renderEdit(root, m[1]);
  else if ((m = path.match(/^\/doc\/([a-z0-9]+)$/))) void renderDetail(root, m[1]);
  else renderHome(root, start);
}

/** Back from the Freigabe screen to the normal Tresor (no hashchange, gate() decides). */
function leavePairing(): void {
  history.replaceState(null, "", "#/");
  void gate();
}

function fatal(text: string): void {
  mount(
    root,
    h(
      "main",
      { class: "auth" },
      h("p", { class: "error" }, text),
      h(
        "button",
        {
          type: "button",
          class: "link-btn",
          onclick: () => confirmLogout(start),
        },
        "Abmelden"
      )
    )
  );
}

// Once per opening: does the server expect our Stempel?
let stampChecked = false;
session.onLock(() => (stampChecked = false));
async function checkStamp(): Promise<boolean> {
  try {
    const vault = await getVault();
    const want = session.getStampHash();
    if (!vault || vault.proof_hash !== want) {
      fatal("Dein Schlüssel passt nicht zum Tresor-Eintrag auf dem Server. Ändern ist deshalb gesperrt. Das muss per SSH geprüft werden.");
      return false;
    }
    stampChecked = true;
    afterOpening(); // sign of life for the Totmannschalter
    // letters left unread (tab closed while the AI was reading): read now, several at once
    void import("./read-letter").then(({ readAllUnread }) => readAllUnread(refreshHome)).catch(() => {});
    const key = session.getDataKey();
    void import("./mail-notifications").then(({ watchMail }) => {
      if (!session.isUnlocked() || session.getDataKey() !== key) return;
      let warned = false;
      watchMail((result) => {
        if (result.imported) refreshHome();
        if (result.failed && !warned) toast("Einige Mails konnten noch nicht abgelegt werden. Vaulty versucht es erneut.");
        warned = result.failed > 0;
      }, refreshHome);
    }).catch(() => {});
    return true;
  } catch (err) {
    fatal("Vaulty ist nicht erreichbar: " + errorMessage(err));
    return false;
  }
}

// Logged in: the Schlüssel must be set up (first device) and opened (every app start).
async function gate(): Promise<void> {
  if (!pb.authStore.isValid) return start();
  if (session.isUnlocked()) {
    if (!stampChecked && !(await checkStamp())) return;
    return route();
  }
  try {
    const vault = await getVault();
    const pairing = pairingFromHash(window.location.hash);
    if (!vault || !vault.confirmed) renderVaultSetup(root, vault, () => void gate());
    // Freigabe link from a QR code: Face ID there opens the Tresor and answers in one go.
    else if (pairing) void (pairing.kind === "freigabe" ? renderApprove : renderReceive)(root, pairing.id, pairing.key, leavePairing);
    else renderUnlock(root, vault, await listDevices(), () => void gate());
  } catch (err) {
    mount(root, h("main", { class: "auth" }, h("p", { class: "error" }, "Vaulty ist nicht erreichbar: " + errorMessage(err))));
  }
}

/** Link from a Vaulty mail (new login address, new password): works logged in or not. */
function showAccountLink(): boolean {
  const link = accountLinkFromHash(window.location.hash);
  if (!link) return false;
  renderAccountLink(root, link, () => {
    history.replaceState(null, "", "#/");
    void start();
  });
  return true;
}

async function start(): Promise<void> {
  if (showAccountLink()) return;
  try {
    if (pb.authStore.isValid) {
      try {
        await pb.collection("users").authRefresh();
        return gate();
      } catch (err) {
        // only a refused login logs out; no network or the login brake must not
        const status = err instanceof ClientResponseError ? err.status : 0;
        if (status === 401 || status === 403 || status === 404) pb.authStore.clear();
        else return gate();
      }
    }
    session.lock();
    if (await needsSetup()) renderSetup(root, () => void gate());
    else renderLogin(root, () => void gate());
  } catch (err) {
    mount(root, h("main", { class: "auth" }, h("p", { class: "error" }, "Vaulty ist nicht erreichbar: " + errorMessage(err))));
  }
}

window.addEventListener("hashchange", () => {
  if (showAccountLink()) return;
  if (!pb.authStore.isValid) return;
  if (session.isUnlocked()) route();
  else void gate();
});

/**
 * The Tresor just closed: clear the screen at once (no network, no valid login needed), then load the page
 * anew. Only a fresh page is sure to hold nothing of the letters that were open in this tab (Prüfrunde 5):
 * the Schlüssel and the caches are wiped on lock, but anything still pointing at an old screen kept it.
 * The login stays (browser storage), so the page opens at "Vaulty öffnen" again.
 */
function showLocked(): void {
  mount(root, h("main", { class: "auth" }, h("p", { class: "muted" }, "Vaulty ist geschlossen.")));
  window.location.reload();
}

// After 15 minutes without use the Schlüssel is closed.
session.watchIdle(showLocked);

// Logged out in another tab (or the login was dropped): close this tab's Tresor too.
// The login lives in the browser storage (api.ts), another tab's logout shows up as a storage event.
function lockIfLoggedOut(): void {
  if (!pb.authStore.token && session.isUnlocked()) {
    session.lock();
    showLocked();
  }
}
pb.authStore.onChange(lockIfLoggedOut);
window.addEventListener("storage", lockIfLoggedOut);

void start();
