// Previous/next letter on the letter page, in the order of the list the letter was opened from (same folder,
// search and sorting). Only kept in memory: after a reload, or for a letter opened from anywhere else
// ("Läuft bald ab", sources of "Vaulty fragen"), the letter page shows no arrows.
import * as session from "./session";
import { neighboursIn, type Neighbours } from "./browse-order";

let order: string[] = [];
session.onLock(() => { order = []; });

export function setBrowseOrder(ids: readonly string[]): void {
  order = ids.slice();
}

export function clearBrowseOrder(): void {
  order = [];
}

export function neighbours(id: string): Neighbours | null {
  return neighboursIn(order, id);
}

// PC: the arrow keys left and right browse too, unless the cursor is in a field.
window.addEventListener("keydown", (e) => {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  const target = e.target instanceof Element ? e.target : null;
  if (target?.closest("input, textarea, select, [contenteditable]")) return;
  // Not while a scan or the camera is open over the letter ("Seite anhängen"): the scan would be gone.
  if (document.querySelector(".scan-layer")) return;
  const m = window.location.hash.match(/^#\/doc\/([a-z0-9]+)$/);
  if (!m || !session.isUnlocked()) return;
  const n = neighbours(m[1]);
  const to = n && (e.key === "ArrowLeft" ? n.prev : n.next);
  if (!to) return;
  e.preventDefault();
  window.location.hash = `#/doc/${to}`;
});
