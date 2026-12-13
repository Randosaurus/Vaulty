// Eigene Ordner: folders the user makes besides the fixed ones (e.g. "Gehalt 2026").
// The list of names is locked with the Schlüssel (vaults.own_folders); which letter is in which
// own folder is stored in the letter's locked meta (own_folders = folder ids). A letter can be in several
// own folders. Deleting a folder only removes the name: letters keep their fixed folder, and
// their stale id simply points to nothing any more.

import { getVault, currentUserId, saveOwnFoldersWrap, ConflictError, type VaultRecord } from "./api";
import { lockSecret, openSecret } from "./vault";
import * as session from "./session";

import { cleanFolders, cleanName, sameName, MAX_OWN_FOLDERS, type OwnFolder } from "./own-folders-pure";
export { cleanName, MAX_OWN_FOLDERS, MAX_NAME, withFolder, withoutFolder, type OwnFolder } from "./own-folders-pure";

const PURPOSE = "own-folders";
let cache: OwnFolder[] | null = null;
session.onLock(() => (cache = null));

const BROKEN = "Die Liste der eigenen Ordner lässt sich nicht öffnen. Ändern ist deshalb gesperrt.";

/** The stored list; throws when it exists but cannot be opened (it must never be overwritten then). */
async function stored(): Promise<{ vault: VaultRecord; list: OwnFolder[] }> {
  const vault = await getVault();
  if (!vault) throw new Error("Tresor ist nicht eingerichtet.");
  if (!vault.own_folders) return { vault, list: [] };
  try {
    return { vault, list: cleanFolders(JSON.parse(await openSecret(vault.own_folders, session.getDataKey(), currentUserId(), PURPOSE))) };
  } catch {
    throw new Error(BROKEN);
  }
}

export async function loadOwnFolders(): Promise<OwnFolder[]> {
  if (cache) return cache;
  let list: OwnFolder[];
  try {
    list = (await stored()).list;
  } catch {
    // Shown as no own folders for now, but never remembered as "none" (Prüfrunde 3, A11): the next
    // call tries again, and changing stays locked (change() reads again and refuses).
    return [];
  }
  if (session.isUnlocked()) cache = list;
  return list;
}

/** Reads the list again (another device may have changed it); throws when it cannot be read or opened. */
export async function freshOwnFolders(): Promise<OwnFolder[]> {
  const list = (await stored()).list;
  if (session.isUnlocked()) cache = list;
  return list;
}

/** Only after loadOwnFolders(); [] before. */
export function cachedOwnFolders(): OwnFolder[] {
  return cache ?? [];
}

/**
 * Applies one change to the list as it is stored right now (another device may have added a folder
 * meanwhile, so never the list this device had in memory). Saved only if nobody changed it in between;
 * otherwise read again and apply once more.
 */
async function change(apply: (list: OwnFolder[]) => OwnFolder[]): Promise<OwnFolder[]> {
  for (let attempt = 0; ; attempt++) {
    const { vault, list } = await stored();
    const clean = cleanFolders(apply(list));
    try {
      await saveOwnFoldersWrap(vault, await lockSecret(JSON.stringify(clean), session.getDataKey(), currentUserId(), PURPOSE));
    } catch (err) {
      if (err instanceof ConflictError && attempt < 2) continue;
      throw err;
    }
    if (session.isUnlocked()) cache = clean;
    return clean;
  }
}

function newId(): string {
  const abc = "abcdefghijklmnopqrstuvwxyz0123456789";
  let id = "";
  for (const b of crypto.getRandomValues(new Uint8Array(16))) if (b < 252 && id.length < 8) id += abc[b % 36];
  return id.length === 8 ? id : newId();
}

/** Throws a readable error for an empty, duplicate or too many names. */
export async function createOwnFolder(name: string): Promise<OwnFolder> {
  const clean = cleanName(name);
  if (!clean) throw new Error("Bitte einen Namen eingeben.");
  const folder = { id: newId(), name: clean };
  await change((list) => {
    if (list.some((f) => sameName(f.name, clean))) throw new Error(`Einen Ordner „${clean}“ gibt es schon.`);
    if (list.length >= MAX_OWN_FOLDERS) throw new Error(`Es gehen höchstens ${MAX_OWN_FOLDERS} eigene Ordner.`);
    return [...list, folder];
  });
  return folder;
}

export async function renameOwnFolder(id: string, name: string): Promise<void> {
  const clean = cleanName(name);
  if (!clean) throw new Error("Bitte einen Namen eingeben.");
  await change((list) => {
    if (list.some((f) => f.id !== id && sameName(f.name, clean))) throw new Error(`Einen Ordner „${clean}“ gibt es schon.`);
    return list.map((f) => (f.id === id ? { ...f, name: clean } : f));
  });
}

/** Pins a folder to the top of the list, or lets it go back to its A–Z place. */
export async function pinOwnFolder(id: string, pinned: boolean): Promise<void> {
  await change((list) => {
    if (!list.some((f) => f.id === id)) throw new Error("Den Ordner gibt es nicht mehr.");
    return list.map((f) => (f.id === id ? (pinned ? { ...f, pinned: true as const } : { id: f.id, name: f.name }) : f));
  });
}

export async function deleteOwnFolder(id: string): Promise<void> {
  await change((list) => list.filter((f) => f.id !== id));
}

/** The letter's own folders that still exist (in the A–Z order of the folder list). */
export function ownFoldersOf(meta: { own_folders: string[] }): OwnFolder[] {
  return cachedOwnFolders().filter((f) => meta.own_folders.includes(f.id));
}
