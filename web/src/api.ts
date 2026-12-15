import PocketBase, { BaseAuthStore, ClientResponseError, type AuthRecord, type RecordModel } from "pocketbase";
import type { PairingWrap, Wrap } from "./vault";
import type { Entry } from "./notfall";
import * as session from "./session";

// Where the login is kept. A fresh login lives only in this tab (sessionStorage): close the tab
// and it is gone, so nothing stays behind on a foreign PC. Only when this device opens the
// Tresor with its own passkey (or gets one) does the login move to localStorage (30 days).
const REMEMBERED = "pocketbase_auth"; // same key as the SDK's LocalAuthStore, so old logins stay valid
const TAB_ONLY = "tresor_auth_tab";

class TresorAuthStore extends BaseAuthStore {
  private stored(): { token?: string; record?: AuthRecord } {
    const raw = sessionStorage.getItem(TAB_ONLY) ?? localStorage.getItem(REMEMBERED);
    try {
      return (raw && JSON.parse(raw)) || {};
    } catch {
      return {};
    }
  }
  get token(): string {
    return this.stored().token || "";
  }
  get record(): AuthRecord {
    return this.stored().record ?? null;
  }
  get model(): AuthRecord {
    return this.record;
  }
  save(token: string, record?: AuthRecord): void {
    const text = JSON.stringify({ token, record: record ?? null });
    const remembered = sessionStorage.getItem(TAB_ONLY) === null && localStorage.getItem(REMEMBERED) !== null;
    if (remembered) localStorage.setItem(REMEMBERED, text);
    else sessionStorage.setItem(TAB_ONLY, text);
    super.save(token, record);
  }
  clear(): void {
    sessionStorage.removeItem(TAB_ONLY);
    localStorage.removeItem(REMEMBERED);
    super.clear();
  }
  /** This is the user's own device: keep the login for its normal 30 days. */
  remember(): void {
    const text = sessionStorage.getItem(TAB_ONLY);
    if (text === null) return;
    localStorage.setItem(REMEMBERED, text);
    sessionStorage.removeItem(TAB_ONLY);
  }
}

const authStore = new TresorAuthStore();
export const pb = new PocketBase(window.location.origin, authStore);

/** Called once this device opened the Tresor with its own passkey or was just freigeschaltet. */
export function rememberLogin(): void {
  authStore.remember();
}
pb.autoCancellation(false);

export function confirmLogout(onLogout: () => void): void {
  if (!confirm("Möchtest du dich abmelden?")) return;
  // Prüfrunde 3, A5: the login goes first. While the Tresor is open, main.ts (lockIfLoggedOut) then
  // closes it and replaces the screen at once, without waiting for the network; the login screen follows.
  const wasOpen = session.isUnlocked();
  pb.authStore.clear();
  session.lock();
  if (!wasOpen) onLogout();
}

// Every request carries the Stempel once Vaulty is open: without it the server refuses changes (pb_hooks/stempel.pb.js).
const STAMP_HEADER = "X-Tresor-Stempel";
const VERSION_HEADER = "X-Tresor-Stand";
pb.beforeSend = (url, options) => {
  // Also when reading: some vault fields are shown only with it (Prüfrunde 3, C2).
  const stamp = session.getStamp();
  if (stamp) {
    options.headers = { ...(options.headers as Record<string, string>), [STAMP_HEADER]: stamp };
  }
  return { url, options };
};

/** Someone (another device, or the AI in the background) changed the letter meanwhile. */
export class ConflictError extends Error {
  constructor() {
    super("Dieser Brief wurde inzwischen woanders geändert.");
  }
}

function conflictAware(err: unknown): never {
  if (err instanceof ClientResponseError && err.status === 409) throw new ConflictError();
  throw err;
}

/** Send the loaded version for changes that reject concurrent updates. */
const onVersion = (doc: { updated: string }) => ({ headers: { [VERSION_HEADER]: doc.updated } });

export async function needsSetup(): Promise<boolean> {
  const res = await pb.send("/api/tresor/setup", { method: "GET" });
  return !!res.needsSetup;
}

export async function runSetup(email: string, password: string): Promise<void> {
  const res = await pb.send("/api/tresor/setup", { method: "POST", body: { email, password } });
  pb.authStore.save(res.token, res.record);
}

// --- Schlüssel copies (see vault.ts) ---

export interface VaultRecord extends RecordModel {
  owner: string;
  updated: string;
  emergency: Wrap;
  confirmed: boolean;
  ai_key: Wrap | null;
  ai_notes?: Wrap | null;
  backup_recipient: string;
  mail_recipient?: string;
  mail_sender?: string;
  mail_senders?: string[] | null;
  proof_hash: string;
  deadline_reminders_paused?: boolean;
  deadline_reminder_recipients?: string[] | null;
  deadline_reminder_days?: number[] | null;
  /** Names of the Eigene Ordner, locked with the Schlüssel (own-folders.ts). */
  own_folders?: Wrap | null;
  /** Stichwort for SPLIT in the mail import, locked with the Schlüssel; null = the default (mail-split-store.ts). */
  mail_split?: Wrap | null;
  /** Stichwort for confidential mails (Schwärzen, Schritt 5), locked with the Schlüssel; null = off. */
  mail_secret?: Wrap | null;
}

export interface DeviceRecord extends RecordModel {
  owner: string;
  name: string;
  credential_id: string;
  prf_salt: string;
  wrap: Wrap;
}

export function currentUserId(): string {
  return pb.authStore.record?.id ?? "";
}

export async function getVault(): Promise<VaultRecord | null> {
  const list = await pb.collection<VaultRecord>("vaults").getList(1, 1, { filter: pb.filter("owner = {:o}", { o: currentUserId() }) });
  return list.items[0] ?? null;
}

export async function saveVault(existing: VaultRecord | null, emergency: Wrap, proofHash: string): Promise<VaultRecord> {
  const vaults = pb.collection<VaultRecord>("vaults");
  if (existing) return vaults.update(existing.id, { emergency, confirmed: false, proof_hash: proofHash });
  return vaults.create({ owner: currentUserId(), emergency, confirmed: false, proof_hash: proofHash });
}

/** Needs the old password; afterwards every other login is invalid, so we log in again here. */
export async function changePassword(oldPassword: string, password: string): Promise<void> {
  const record = pb.authStore.record;
  if (!record) throw new Error("Nicht angemeldet.");
  await pb.collection("users").update(record.id, { oldPassword, password, passwordConfirm: password });
  await pb.collection("users").authWithPassword(String(record.email), password);
}

// --- Anmeldeadresse ändern, Passwort vergessen (mail links, pb_hooks/konto.pb.js) ---

/** Sends the confirmation link to the new address (needs the Stempel, sent by beforeSend). */
export async function requestEmailChange(newEmail: string): Promise<void> {
  await pb.collection("users").requestEmailChange(newEmail);
}

/** `check`: the random value that stands only in the mail's link (pb_hooks/lib/konto-check.js, Prüfrunde 6). */
export async function confirmEmailChange(token: string, check: string, password: string): Promise<void> {
  await pb.send("/api/collections/users/confirm-email-change", { method: "POST", body: { token, check, password } });
}

export async function requestPasswordReset(email: string): Promise<void> {
  await pb.collection("users").requestPasswordReset(email);
}

export async function confirmPasswordReset(token: string, check: string, password: string): Promise<void> {
  await pb.send("/api/collections/users/confirm-password-reset", { method: "POST", body: { token, check, password, passwordConfirm: password } });
}

export async function reloadVault(id: string): Promise<VaultRecord> {
  return pb.collection<VaultRecord>("vaults").getOne(id);
}

export async function confirmVault(id: string): Promise<void> {
  await pb.collection("vaults").update(id, { confirmed: true });
}

export async function listDevices(): Promise<DeviceRecord[]> {
  return pb.collection<DeviceRecord>("devices").getFullList({ filter: pb.filter("owner = {:o}", { o: currentUserId() }) });
}

export async function deleteDevice(id: string): Promise<void> {
  await pb.collection("devices").delete(id);
}

/** Notfallcode tauschen: the new locked copy replaces the old one (only after the probe). */
export async function saveEmergency(vault: VaultRecord, emergency: Wrap): Promise<void> {
  await pb.collection("vaults").update(vault.id, { emergency }, onVersion(vault));
}

export async function addDevice(name: string, credentialId: string, prfSalt: string, wrap: Wrap): Promise<void> {
  await pb.collection("devices").create({ owner: currentUserId(), name, credential_id: credentialId, prf_salt: prfSalt, wrap });
}

// --- Freigabe per QR (Stück 3, pb_hooks/freigabe.pb.js) ---

export interface PairingRequest {
  name: string;
  expires: number;
  answered: boolean;
  wrap: (PairingWrap | Wrap) | null;
}

export async function createPairing(name: string): Promise<{ id: string; lifetimeMs: number }> {
  return pb.send("/api/tresor/freigabe", { method: "POST", body: { name } });
}

/** null = expired, used or unknown. Hands out the locked copy only once (peek: only look, never take). */
export async function getPairing(id: string, peek = false): Promise<PairingRequest | null> {
  try {
    return await pb.send(`/api/tresor/freigabe/${id}${peek ? "?peek=1" : ""}`, { method: "GET" });
  } catch (err) {
    if (err instanceof ClientResponseError && err.status === 404) return null;
    throw err;
  }
}

export async function answerPairing(id: string, wrap: PairingWrap | Wrap): Promise<void> {
  await pb.send(`/api/tresor/freigabe/${id}`, { method: "POST", body: { wrap } });
}

export async function cancelPairing(id: string): Promise<void> {
  await pb.send(`/api/tresor/freigabe/${id}`, { method: "DELETE" });
}

export const FOLDERS = [
  { key: "contracts", label: "Verträge", icon: "contract" },
  { key: "insurance", label: "Versicherung", icon: "shield" },
  { key: "bank", label: "Bank", icon: "bank" },
  // the key stays "salary" (letters remember the key): everything about the job, not only payslips
  { key: "salary", label: "Beruf", icon: "briefcase" },
  { key: "tax", label: "Steuer", icon: "receipt" },
  { key: "housing", label: "Wohnung", icon: "home" },
  { key: "health", label: "Gesundheit", icon: "health" },
  { key: "ids", label: "Ausweise", icon: "id" },
  // only invoices that fit none of the folders above (a doctor's bill stays in Gesundheit and so on)
  { key: "invoices", label: "Rechnungen", icon: "cash" },
  { key: "other", label: "Sonstiges", icon: "box" },
] as const;

export function folderLabel(key: string): string {
  return FOLDERS.find((f) => f.key === key)?.label ?? "Sonstiges";
}

export const DEADLINE_LABELS: Record<string, string> = {
  pay: "Zahlen bis",
  valid: "Gültig bis",
  cancel: "Kündigen bis",
  "": "Frist",
};

export type { Fact } from "./letter";

/** A letter as the server stores it: only title and deadline are readable, the rest is locked. */
export interface DocumentRecord extends RecordModel {
  owner: string;
  pages: string[];
  title: string;
  deadline: string;
  key_wrap: Wrap | null;
  meta: Wrap | null;
  /** "waiting": marked "streng vertraulich", nothing reads it before the owner has marked it (Schwärzen, NEXTSTEPS 1). */
  ai_status: "" | "pending" | "processing" | "done" | "error" | "waiting";
  ai_error: string;
  /** "Streng vertraulich", also readable on the server (Schwärzen): it then waits whenever it gets new pages. */
  confidential?: boolean;
  /** In the Papierkorb since (empty = not). */
  trashed: string;
  created: string;
  updated: string;
}

export const documents = () => pb.collection<DocumentRecord>("documents");

/** PocketBase ids: 15 characters a-z0-9. Chosen on the device so the letter's id can be bound into its encryption. */
export function newRecordId(): string {
  const abc = "abcdefghijklmnopqrstuvwxyz0123456789";
  let id = "";
  for (const b of crypto.getRandomValues(new Uint8Array(32))) {
    if (b < 252 && id.length < 15) id += abc[b % 36];
  }
  return id.length === 15 ? id : newRecordId();
}

/**
 * Stores a new locked letter. `existed`: the server had it already (an earlier try or another device made it),
 * so it is locked with that one's key, not with the one sent now (Prüfrunde 6).
 */
export async function createLockedDocument(
  id: string, title: string, keyWrap: Wrap, meta: Wrap, pages: Uint8Array[], confidential = false
): Promise<{ record: DocumentRecord; existed: boolean }> {
  const data = new FormData();
  // "Streng vertraulich" (Schwärzen): it waits from its first moment, before any device could read it.
  if (confidential) {
    data.append("confidential", "true");
    data.append("ai_status", "waiting");
  }
  data.append("id", id);
  data.append("owner", currentUserId());
  data.append("title", title);
  data.append("key_wrap", JSON.stringify(keyWrap));
  data.append("meta", JSON.stringify(meta));
  pages.forEach((p, i) => data.append("pages", new Blob([p as BlobPart], { type: "application/octet-stream" }), `seite${i + 1}.bin`));
  for (let attempt = 1; ; attempt++) {
    try {
      return { record: await documents().create(data), existed: false };
    } catch (err) {
      const status = (err as { status?: number }).status;
      // The server takes at most 20 new entries in 5 seconds ("*:create" in pb_migrations): wait, then the same
      // letter again (Prüfrunde 5).
      if (status === 429 && attempt < CREATE_TRIES) {
        await new Promise((resolve) => setTimeout(resolve, CREATE_WAIT));
        continue;
      }
      // The id is chosen before sending, so the same id means the same letter: when the answer got lost after
      // the server stored it, or an earlier try ("Erneut versuchen") got through, the letter is there already.
      if (status !== 429) {
        const stored = await documents().getOne(id).catch(() => null);
        if (stored) return { record: stored, existed: true };
      }
      throw err;
    }
  }
}

/** Tries and pause for a new letter that meets the server's brake (createLockedDocument). */
const CREATE_TRIES = 6;
const CREATE_WAIT = 3000;

/** Changes a letter, but only if nobody changed it since `doc` was loaded (else ConflictError). */
export async function updateDocument(doc: DocumentRecord, data: Record<string, unknown> | FormData): Promise<DocumentRecord> {
  return documents().update(doc.id, data, onVersion(doc)).catch(conflictAware);
}

export async function appendLockedPages(doc: DocumentRecord, pages: Uint8Array[], waiting = false): Promise<DocumentRecord> {
  const data = new FormData();
  // A new page of a letter marked "streng vertraulich" has no black boxes yet: the letter waits again, in the same
  // change, so no device reads the new page unmarked (Schwärzen).
  if (waiting) data.append("ai_status", "waiting");
  pages.forEach((p, i) => data.append("pages+", new Blob([p as BlobPart], { type: "application/octet-stream" }), `seite${doc.pages.length + i + 1}.bin`));
  return updateDocument(doc, data);
}

/** Papierkorb: in, back out, or gone for good (only from the Papierkorb). */
export function trashDocument(doc: DocumentRecord): Promise<DocumentRecord> {
  return updateDocument(doc, { trashed: new Date().toISOString().replace("T", " ") });
}
export function restoreDocument(doc: DocumentRecord): Promise<DocumentRecord> {
  return updateDocument(doc, { trashed: "" });
}
export async function deleteDocument(doc: DocumentRecord): Promise<void> {
  await documents().delete(doc.id, onVersion(doc)).catch(conflictAware);
}

/** Downloads one locked page file. */
export async function fetchPageFile(doc: DocumentRecord, name: string): Promise<Uint8Array> {
  const token = await pb.files.getToken();
  const res = await fetch(pb.files.getURL(doc, name, { token }));
  if (!res.ok) throw new Error(`Seite konnte nicht geladen werden (${res.status}).`);
  return new Uint8Array(await res.arrayBuffer());
}

export async function saveBackupRecipient(vault: VaultRecord, recipient: string): Promise<void> {
  await pb.collection("vaults").update(vault.id, { backup_recipient: recipient }, onVersion(vault));
}

export type ReminderSettingsChange = Partial<Pick<VaultRecord, "deadline_reminder_recipients" | "deadline_reminder_days" | "deadline_reminders_paused">>;

export function saveReminderSettings(vault: VaultRecord, change: ReminderSettingsChange): Promise<VaultRecord> {
  return pb.collection<VaultRecord>("vaults").update(vault.id, change, onVersion(vault));
}

// --- Notfallmappe and Totmannschalter (pb_hooks/notfall.pb.js; reading needs the Stempel too) ---

export interface Vertrauensperson {
  name: string;
  mail: string;
}

export interface NotfallData {
  exists: boolean;
  /** counter of the owner's own changes; every change sends the one it was made on (Prüfrunde 3, A4) */
  stand: number;
  aktiv: boolean;
  name: string;
  personen: Vertrauensperson[];
  anweisungen: string;
  mail_subject: string;
  mail_text: string | null;
  /** the readable list for the mail, written by the server from `eintraege` */
  liste: string;
  /** the owner's entries (contracts, insurances, banks) */
  eintraege: Entry[];
  /** suggestions the owner hid, locked with the Schlüssel (mappe.ts openHidden) */
  ausgeblendet: Wrap | null;
  testmodus: boolean;
  test_mail: string;
  /** test mode ends by itself at this time */
  test_bis: string;
  /** last sign of life, server time */
  zuletzt_da: string;
}

export type NotfallChange = Partial<Pick<NotfallData, "aktiv" | "name" | "personen" | "anweisungen" | "mail_subject" | "eintraege" | "ausgeblendet" | "testmodus" | "test_mail">>
  & { mail_text?: string | null; /** with personen: the list the change was made on (server refuses if it changed) */ personen_vorher?: Vertrauensperson[];
    /** the counter the change was made on */ stand?: number };

export function getNotfall(): Promise<NotfallData> {
  return pb.send<NotfallData>("/api/tresor/notfall", { method: "GET", headers: { [STAMP_HEADER]: session.getStamp() } });
}

export function saveNotfall(change: NotfallChange): Promise<NotfallData> {
  return pb.send<NotfallData>("/api/tresor/notfall", { method: "POST", body: change });
}

/** Written by the nightly backup script; null until it has run once. Times are ISO (UTC). */
export interface BackupStatus {
  ok: boolean;
  /** the run found no backup key (not switched on yet) */
  off: boolean;
  tried: string;
  last_ok: string;
  target: string;
  retention: string;
}

export async function getBackupStatus(): Promise<BackupStatus | null> {
  const res = await pb.send<{ status: BackupStatus | null }>("/api/tresor/backup", { method: "GET", headers: { [STAMP_HEADER]: session.getStamp() } });
  return res.status;
}

export function getMailQueue(): Promise<{ address: string; pending: string[] }> {
  return pb.send("/api/tresor/mail", { method: "GET", headers: { [STAMP_HEADER]: session.getStamp() } });
}

export async function getMailPacket(id: string): Promise<Uint8Array<ArrayBuffer>> {
  const res = await fetch(`/api/tresor/mail/${encodeURIComponent(id)}`, {
    headers: { Authorization: pb.authStore.token, [STAMP_HEADER]: session.getStamp() },
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Verschlüsselte Mail nicht abrufbar.");
  return new Uint8Array(await res.arrayBuffer());
}

export async function connectMailEvents(signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
  const response = await fetch("/api/realtime", {
    headers: { Accept: "text/event-stream", Authorization: pb.authStore.token, [STAMP_HEADER]: session.getStamp() },
    cache: "no-store", signal,
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error("Mail-Benachrichtigung nicht erreichbar.");
  }
  return response.body;
}

export async function subscribeToMailEvents(clientId: string, signal: AbortSignal): Promise<void> {
  const response = await fetch("/api/realtime", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: pb.authStore.token, [STAMP_HEADER]: session.getStamp() },
    body: JSON.stringify({ clientId, subscriptions: ["vaulty-mail"] }),
    signal,
  });
  if (!response.ok) throw new Error("Mail-Benachrichtigung nicht verfügbar.");
}
export function acknowledgeMail(id: string): Promise<void> {
  return pb.send(`/api/tresor/mail/${encodeURIComponent(id)}`, { method: "POST" });
}

export async function saveMailRecipient(vault: VaultRecord, recipient: string, senders: string[]): Promise<VaultRecord> {
  return pb.collection<VaultRecord>("vaults").update(vault.id, { mail_recipient: recipient, mail_senders: senders }, onVersion(vault));
}

export async function saveMailSplit(vault: VaultRecord, word: Wrap): Promise<VaultRecord> {
  return pb.collection<VaultRecord>("vaults").update(vault.id, { mail_split: word }, onVersion(vault));
}

export async function saveMailSecret(vault: VaultRecord, word: Wrap): Promise<VaultRecord> {
  return pb.collection<VaultRecord>("vaults").update(vault.id, { mail_secret: word }, onVersion(vault));
}
/** Sign of life for the Totmannschalter: sent every time the Tresor is opened. */
/** The server's time of the sign of life; "" when there is no Mappe (then nothing needs one). */
export async function signOfLife(): Promise<string> {
  const answer = await pb.send<{ zuletzt_da?: unknown }>("/api/tresor/lebenszeichen", { method: "POST" });
  return typeof answer?.zuletzt_da === "string" ? answer.zuletzt_da : "";
}

/** Throws ConflictError when the vault changed since it was loaded (another device). */
export async function saveOwnFoldersWrap(vault: VaultRecord, wrap: Wrap): Promise<void> {
  await pb.collection("vaults").update(vault.id, { own_folders: wrap }, onVersion(vault)).catch(conflictAware);
}

export async function saveAiNotes(vault: VaultRecord, notes: Wrap | null): Promise<void> {
  await pb.collection("vaults").update(vault.id, { ai_notes: notes }, onVersion(vault)).catch(conflictAware);
}

export async function saveAiKey(vault: VaultRecord, aiKey: Wrap | null): Promise<void> {
  await pb.collection("vaults").update(vault.id, { ai_key: aiKey }, onVersion(vault));
}

export { parseDate, parseDay, formatDate, formatDay, daysUntil } from "./dates";
import { formatDay, daysUntil } from "./dates";

export function deadlineText(doc: { deadline: string; deadline_kind: string }): string {
  const days = daysUntil(doc.deadline);
  if (days === null) return "";
  const label = DEADLINE_LABELS[doc.deadline_kind] ?? "Frist";
  const when = days < 0 ? `seit ${-days} Tag${days === -1 ? "" : "en"} vorbei` : days === 0 ? "heute" : days === 1 ? "morgen" : `in ${days} Tagen`;
  return `${label} ${formatDay(doc.deadline)} · ${when}`;
}
