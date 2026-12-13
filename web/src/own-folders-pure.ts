// Pure part of own-folders.ts (no DOM, no network): also runs in Node for tests.

export interface OwnFolder {
  id: string;
  name: string;
  /** Shown at the top of the list (pinned by the user); missing = not pinned. */
  pinned?: true;
}

export const MAX_OWN_FOLDERS = 50;
export const MAX_NAME = 40;

/** Cleans what was stored or typed: trimmed names, no duplicates, pinned ones first, then A–Z. */
export function cleanFolders(value: unknown): OwnFolder[] {
  const out: OwnFolder[] = [];
  for (const f of Array.isArray(value) ? value : []) {
    const id = typeof f?.id === "string" && /^[a-z0-9]{8}$/.test(f.id) ? f.id : "";
    const name = typeof f?.name === "string" ? cleanName(f.name) : "";
    if (id && name && !out.some((o) => o.id === id || sameName(o.name, name))) out.push(f?.pinned === true ? { id, name, pinned: true } : { id, name });
  }
  return out
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || a.name.localeCompare(b.name, "de", { numeric: true }))
    .slice(0, MAX_OWN_FOLDERS);
}

export function cleanName(name: string): string {
  return name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
}

export function sameName(a: string, b: string): boolean {
  return a.localeCompare(b, "de", { sensitivity: "accent" }) === 0;
}

const FOLDER_ID = /^[a-z0-9]{8}$/;

/** Own folders of a letter (folder ids, no duplicates). Letters from before a letter could be in
 *  several own folders stored a single "own_folder"; it is taken over here. */
export function ownFolderIds(meta: { own_folders?: unknown; own_folder?: unknown }): string[] {
  const raw = [...(Array.isArray(meta.own_folders) ? meta.own_folders : []), meta.own_folder];
  const out: string[] = [];
  for (const id of raw) if (typeof id === "string" && FOLDER_ID.test(id) && !out.includes(id)) out.push(id);
  return out.slice(0, MAX_OWN_FOLDERS);
}

export function withFolder(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids : [...ids, id];
}

export function withoutFolder(ids: string[], id: string): string[] {
  return ids.filter((x) => x !== id);
}
