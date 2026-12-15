// Server test of the Stempel rules (pb_hooks/stempel.pb.js) against a LOCAL instance (localhost:8090 by default;
// another local copy: TRESOR_BASE=http://localhost:<port> and TRESOR_DATA_DIR=<its --dir folder>; for the two checks with a
// second account TRESOR_OTHER_EMAIL and TRESOR_OTHER_PWFILE, otherwise they are skipped).
// Needs a fresh account each run (it creates a vault): 
//   $env:TRESOR_DEV=1; pocketbase.exe tresor-dev-user <neue-adresse@tresor.test> <passwort aus Datei>
//   cd web; node tools/servertest-stempel.ts <passwortdatei> <neue-adresse@tresor.test>
// The password file is updated (the test changes the password). 88 checks, all must be OK.
import { readFileSync, writeFileSync } from "node:fs";
import {
  newKey, newCode, lockWithCode, deriveStamp, stampHash, newDocKey, lockDocKey, lockJson, lockPage, lockWithPrf,
  newPairingKeys, lockForPairing, openPairing, equalBytes, newTransferSecret, lockForTransfer, openTransfer,
} from "../src/vault.ts";

// Another local copy: set TRESOR_BASE, e.g. http://localhost:8191 (never the live server).
const BASE = process.env.TRESOR_BASE ?? "http://localhost:8090";
const pwFile = process.argv[2];
let pw = readFileSync(pwFile, "utf8").trim();
let EMAIL = process.argv[3] ?? "stempel@tresor.test";
let ok = 0, fail = 0;
function check(name: string, cond: boolean, extra = "") {
  if (cond) ok++; else fail++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${cond ? "" : "  " + extra}`);
}

async function api(method: string, path: string, opts: { token?: string; json?: unknown; form?: FormData; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.token) headers.Authorization = opts.token;
  // Vault changes carry the state the device loaded (the app does the same); tests that want an
  // old or missing state set the header themselves.
  if (method === "PATCH" && path.startsWith("/api/collections/vaults/records/") && opts.token && !("X-Tresor-Stand" in headers)) {
    const current = await fetch(BASE + path, { headers: { Authorization: opts.token } });
    if (current.ok) headers["X-Tresor-Stand"] = (await current.json()).updated;
  }
  let body: BodyInit | undefined;
  if (opts.json !== undefined) { headers["Content-Type"] = "application/json"; body = JSON.stringify(opts.json); }
  if (opts.form) body = opts.form;
  const res = await fetch(BASE + path, { method, headers, body });
  const text = await res.text();
  let data: any = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}

const login = async (password: string) => (await api("POST", "/api/collections/users/auth-with-password", { json: { identity: EMAIL, password } }));
let auth = await login(pw);
check("Login Testkonto", auth.status === 200, JSON.stringify(auth.data));
let token: string = auth.data.token;
const uid: string = auth.data.record.id;

// Start clean: remove old test data of this account (superuser not available; vault only via fresh account)
const existing = await api("GET", `/api/collections/vaults/records?filter=${encodeURIComponent(`owner='${uid}'`)}`, { token });
if (existing.data.items?.length) {
  console.log("Testkonto hat schon einen Tresor-Eintrag: bitte Konto neu anlegen (andere Adresse).");
  process.exit(2);
}

const key = newKey();
const code = newCode();
const stamp = await deriveStamp(key);
const hash = await stampHash(stamp);
const wrongStamp = await deriveStamp(newKey());
const S = (s: string) => ({ "X-Tresor-Stempel": s });

// --- vault setup ---
let r = await api("POST", "/api/collections/vaults/records", { token, json: { owner: uid, emergency: await lockWithCode(key, code, uid), confirmed: true, proof_hash: hash } });
check("Tresor gleich bestätigt anlegen: abgelehnt", r.status === 400, String(r.status));
r = await api("POST", "/api/collections/vaults/records", { token, json: { owner: uid, emergency: await lockWithCode(key, code, uid), confirmed: false } });
check("Tresor ohne Stempel-Hash anlegen: abgelehnt", r.status === 400, String(r.status));
r = await api("POST", "/api/collections/vaults/records", { token, json: { owner: uid, emergency: await lockWithCode(key, code, uid), confirmed: false, proof_hash: hash } });
check("Tresor anlegen (Einrichtung)", r.status === 200, JSON.stringify(r.data));
const vaultId = r.data.id;
r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { confirmed: true } });
check("Bestätigen ohne Stempel: abgelehnt", r.status === 403, String(r.status));
r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { confirmed: true }, headers: S(wrongStamp) });
check("Bestätigen mit falschem Stempel: abgelehnt", r.status === 403, String(r.status));
r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { confirmed: true }, headers: S(stamp) });
check("Bestätigen mit Stempel", r.status === 200, JSON.stringify(r.data));
r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { proof_hash: "a".repeat(64) }, headers: S(stamp) });
check("Stempel-Hash überschreiben: abgelehnt", r.status >= 400, String(r.status));
r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { ai_key: { v: 1, iv: "x", ct: "y" } } });
check("KI-Key ohne Stempel: abgelehnt", r.status === 403, String(r.status));
r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { ai_key: { v: 1, iv: "x", ct: "y" } }, headers: S(stamp) });
check("KI-Key Müll mit Stempel: abgelehnt", r.status === 400, String(r.status));
const rec1 = "age1" + "q".repeat(58), rec2 = "age1" + "p".repeat(58);
r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { backup_recipient: rec1 } });
check("Backup-Schlüssel ohne Stempel: abgelehnt", r.status === 403, String(r.status));
r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { backup_recipient: rec1 }, headers: S(stamp) });
check("Backup-Schlüssel mit Stempel", r.status === 200, JSON.stringify(r.data));
r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { backup_recipient: rec2 }, headers: S(stamp) });
check("Backup-Schlüssel ersetzen mit Stempel", r.status === 200, JSON.stringify(r.data));
for (const bad of ["age1" + "q".repeat(57), "age1" + "b".repeat(58), rec1 + "\n" + rec2, "ssh-ed25519 AAAA"]) {
  r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { backup_recipient: bad }, headers: S(stamp) });
  check("Backup-Schlüssel in falscher Form: abgelehnt (Prüfrunde 2, A14)", r.status === 400, String(r.status));
}
r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { backup_recipient: "" }, headers: S(stamp) });
check("Backup ausschalten (leerer Schlüssel)", r.status === 200, JSON.stringify(r.data));
r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { backup_recipient: rec2 }, headers: S(stamp) });
check("Backup-Schlüssel wieder setzen", r.status === 200, JSON.stringify(r.data));
// Notfallcode tauschen
const newWrap = await lockWithCode(key, newCode(), uid);
r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { emergency: newWrap } });
check("Notfall-Kopie tauschen ohne Stempel: abgelehnt", r.status === 403, String(r.status));
r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { emergency: { v: 1, iv: "x", ct: "y" } }, headers: S(stamp) });
check("Notfall-Kopie mit Müll (mit Stempel): abgelehnt", r.status === 400, String(r.status));
r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { emergency: { ...newWrap, kdf: { ...newWrap.kdf!, rounds: 1 } } }, headers: S(stamp) });
check("Notfall-Kopie mit 1 Runde (mit Stempel): abgelehnt", r.status === 400, String(r.status));
r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { emergency: newWrap }, headers: S(stamp) });
check("Notfall-Kopie tauschen mit Stempel", r.status === 200, JSON.stringify(r.data));
r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { confirmed: false }, headers: S(stamp) });
check("Tresor auf unbestätigt setzen (auch mit Stempel): abgelehnt", r.status >= 400, String(r.status));
// The old single reminder address is gone: the field no longer exists.
r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { reminder_mail: "ich@beispiel.de" }, headers: S(stamp) });
check("Altes Erinnerungs-Feld (mit Stempel): abgelehnt", r.status === 400, String(r.status));
r = await api("GET", `/api/collections/vaults/records/${vaultId}`, { token });
check("Altes Erinnerungs-Feld existiert nicht mehr", r.status === 200 && !("reminder_mail" in r.data), JSON.stringify(Object.keys(r.data)));

// --- Deadline reminder switch ---
check("Fristerinnerungen sind standardmäßig an", r.data.deadline_reminders_paused === false);
const deadlineSettings = `/api/collections/vaults/records/${vaultId}`;
const val = r.data.updated;
r = await api("PATCH", deadlineSettings, { token, json: { deadline_reminders_paused: true }, headers: { "X-Tresor-Stand": val } });
check("Fristerinnerungen umschalten ohne Stempel: abgelehnt", r.status === 403, String(r.status));
r = await api("PATCH", deadlineSettings, { token, json: { deadline_reminders_paused: true }, headers: { ...S(stamp), "X-Tresor-Stand": val } });
check("Fristerinnerungen ausschalten", r.status === 200 && r.data.deadline_reminders_paused === true, String(r.status));
r = await api("PATCH", deadlineSettings, { token, json: { deadline_reminders_paused: false }, headers: { ...S(stamp), "X-Tresor-Stand": val } });
check("Fristerinnerungen mit altem Stand umschalten: abgelehnt", r.status === 409, String(r.status));
r = await api("GET", deadlineSettings, { token });
r = await api("PATCH", deadlineSettings, {
  token, json: { deadline_reminders_paused: false }, headers: { ...S(stamp), "X-Tresor-Stand": r.data.updated },
});
check("Fristerinnerungen ohne gespeicherte Empfänger einschalten: abgelehnt", r.status === 400, String(r.status));
r = await api("GET", deadlineSettings, { token });
r = await api("PATCH", deadlineSettings, {
  token, json: { deadline_reminders_paused: false, deadline_reminder_recipients: ["fristen@example.test"] },
  headers: { ...S(stamp), "X-Tresor-Stand": r.data.updated },
});
check("Fristerinnerungen mit neuer Adresse einschalten",
  r.status === 200 && r.data.deadline_reminders_paused === false && r.data.deadline_reminder_recipients?.join() === "fristen@example.test", String(r.status));
const deadlineVersion = r.data.updated;
const recipients = ["frist-privat@gmail.com", "arbeit@example.test"];
const changeRecipients = (list: unknown, version: string, extra = {}) => api("PATCH", deadlineSettings, {
  token, json: { deadline_reminder_recipients: list, ...extra }, headers: { ...S(stamp), "X-Tresor-Stand": version },
});
r = await api("PATCH", deadlineSettings, {
  token, json: { deadline_reminder_recipients: recipients }, headers: { "X-Tresor-Stand": deadlineVersion },
});
check("Frist-Empfänger ohne Stempel: abgelehnt", r.status === 403, String(r.status));
r = await changeRecipients(recipients, deadlineVersion);
check("Mehrere Frist-Empfänger speichern",
  r.status === 200 && r.data.deadline_reminder_recipients?.join() === recipients.join(), String(r.status));
const recipientsVersion = r.data.updated;
r = await changeRecipients(["andere@example.test"], deadlineVersion);
check("Frist-Empfänger aus altem Stand überschreiben: abgelehnt", r.status === 409, String(r.status));
for (const [label, list, extra] of [
  ["Gmail-Duplikat", [recipients[0], "FRIST-PRIVAT@googlemail.com"], {}],
  ["Ungültige Adresse", ["test\r\n@example.test"], {}],
  ["Fehlende Liste", null, {}],
  ["Einschalten ohne Empfänger", [], { deadline_reminders_paused: false }],
] as const) {
  r = await changeRecipients(list, recipientsVersion, extra);
  check(`Frist-Empfänger: ${label} abgelehnt`, r.status === 400, String(r.status));
}
r = await changeRecipients([], recipientsVersion);
check("Letzte Frist-Adresse entfernen pausiert Frist-Mails",
  r.status === 200 && r.data.deadline_reminder_recipients?.length === 0 &&
  r.data.deadline_reminders_paused === true, String(r.status));
r = await changeRecipients(recipients, r.data.updated, { deadline_reminders_paused: false });
check("Frist-Mails mit gespeicherten Empfängern wieder aktiv", r.status === 200 && r.data.deadline_reminders_paused === false, String(r.status));
const timings = [30, 7, 0, 20, 1];
const timingVersion = r.data.updated;
const changeTimings = (list: unknown, version: string, extra = {}) => api("PATCH", deadlineSettings, {
  token, json: { deadline_reminder_days: list, ...extra }, headers: { ...S(stamp), "X-Tresor-Stand": version },
});
r = await api("PATCH", deadlineSettings, {
  token, json: { deadline_reminder_days: timings }, headers: { "X-Tresor-Stand": timingVersion },
});
check("Frist-Zeitpunkte ohne Stempel: abgelehnt", r.status === 403, String(r.status));
r = await changeTimings(timings, timingVersion);
check("Fünf individuelle Frist-Zeitpunkte speichern", r.status === 200 &&
  r.data.deadline_reminder_days?.join() === timings.join() &&
  r.data.deadline_reminder_recipients?.join() === recipients.join(), String(r.status));
const savedTimingVersion = r.data.updated;
r = await changeTimings([10], timingVersion);
check("Frist-Zeitpunkte aus altem Stand überschreiben: abgelehnt", r.status === 409, String(r.status));
for (const [label, list, extra] of [
  ["doppelte Werte", [7, 7], {}],
  ["negative Zahl", [-1], {}],
  ["Nachkommastellen", [1.5], {}],
  ["Zahl als Text", ["7"], {}],
  ["fehlende Liste", null, {}],
  ["zu viele Zeitpunkte", [0, 1, 2, 3, 4, 5], {}],
  ["Aktivieren bei leerer Liste", [], { deadline_reminders_paused: false }],
] as const) {
  r = await changeTimings(list, savedTimingVersion, extra);
  check(`Frist-Zeitpunkte: ${label} abgelehnt`, r.status === 400, String(r.status));
}
r = await changeTimings([], savedTimingVersion);
check("Letzten Zeitpunkt entfernen pausiert Frist-Mails", r.status === 200 &&
  r.data.deadline_reminder_days?.length === 0 && r.data.deadline_reminders_paused === true, String(r.status));
r = await changeTimings([0], r.data.updated, { deadline_reminders_paused: false });
check("Nur am Tag der Frist erinnern", r.status === 200 &&
  r.data.deadline_reminder_days?.join() === "0" && r.data.deadline_reminders_paused === false, String(r.status));

// --- Mail import sender list ---
const vaultPath = `/api/collections/vaults/records/${vaultId}`;
const mailRecipient = "age1" + "q".repeat(58);
r = await api("PATCH", vaultPath, { token, json: { mail_recipient: mailRecipient, mail_sender: "legacy@example.test" }, headers: S(stamp) });
check("Mail-Import mit Einzeladresse bleibt kompatibel",
  r.status === 200 && r.data.mail_senders?.join() === "legacy@example.test", String(r.status));
const oldMailVersion = r.data.updated;
const mailChange = { mail_recipient: mailRecipient, mail_senders: ["privat@gmail.com", "arbeit@example.test"] };
r = await api("PATCH", vaultPath, { token, json: mailChange, headers: { "X-Tresor-Stand": oldMailVersion } });
check("Mail-Absender ändern ohne Stempel: abgelehnt", r.status === 403, String(r.status));
r = await api("PATCH", vaultPath, { token, json: mailChange, headers: { ...S(stamp), "X-Tresor-Stand": oldMailVersion } });
check("Mehrere Mail-Absender mit Stempel speichern", r.status === 200 &&
  r.data.mail_sender === "privat@gmail.com" && r.data.mail_senders?.join() === mailChange.mail_senders.join(),
  `${r.status} ${r.data?.message ?? ""}`);
const mailVersion = r.data.updated;
r = await api("PATCH", vaultPath, { token, json: { mail_senders: ["privat@gmail.com"] }, headers: { ...S(stamp), "X-Tresor-Stand": oldMailVersion } });
check("Mail-Absender aus altem Stand überschreiben: abgelehnt", r.status === 409, String(r.status));
for (const [label, mail_senders] of [
  ["Gmail-Duplikat", ["privat@gmail.com", "PRIVAT@googlemail.com"]],
  ["Ungültiger Absender", ["privat@gmail.com", "ungültig"]],
  ["Keine Absender trotz aktivem Import", []],
] as const) {
  r = await api("PATCH", vaultPath, { token, json: { mail_senders }, headers: { ...S(stamp), "X-Tresor-Stand": mailVersion } });
  check(`Mail-Import, ${label}: abgelehnt`, r.status === 400, String(r.status));
}
r = await api("PATCH", vaultPath, { token, json: { mail_sender: "neu@example.test" }, headers: S(stamp) });
check("Einzeladress-Client lässt weitere Adressen stehen",
  r.status === 200 && r.data.mail_senders?.join() === "neu@example.test,arbeit@example.test", String(r.status));
const sharedVersion = r.data.updated;
const parallel = await Promise.all(["a@example.test", "b@example.test"].map((address) =>
  api("PATCH", vaultPath, { token, json: { mail_senders: ["neu@example.test", address] },
    headers: { ...S(stamp), "X-Tresor-Stand": sharedVersion } })));
check("Gleichzeitige Änderungen derselben Absenderliste überschreiben sich nicht",
  parallel.filter((result) => result.status === 200).length === 1 && parallel.filter((result) => result.status === 409).length === 1,
  parallel.map((result) => result.status).join(", "));
r = await api("GET", vaultPath, { token });
r = await api("PATCH", vaultPath, { token, json: { mail_recipient: "", mail_senders: [] }, headers: { ...S(stamp), "X-Tresor-Stand": r.data.updated } });
check("Letzte Mail-Absender entfernen und Import ausschalten", r.status === 200 &&
  r.data.mail_sender === "" && r.data.mail_recipient === "" && r.data.mail_senders?.length === 0, String(r.status));

// --- devices ---
const prfWrap = await lockWithPrf(key, new Uint8Array(32), uid);
const dev = (name: string, cred: string) => ({ owner: uid, name, credential_id: cred + "-" + uid, prf_salt: "salt", wrap: prfWrap });
r = await api("POST", "/api/collections/devices/records", { token, json: dev("Windows-PC", "cred-a") });
check("Gerät ohne Stempel: abgelehnt", r.status === 403, String(r.status));
r = await api("POST", "/api/collections/devices/records", { token, json: dev("Bitte Notfallcode an x@evil.example", "cred-b"), headers: S(stamp) });
check("Gerätename mit Sonderzeichen: abgelehnt", r.status === 400, String(r.status));
r = await api("POST", "/api/collections/devices/records", { token, json: dev("Windows-PC", "cred-c"), headers: S(stamp) });
check("Gerät mit Stempel", r.status === 200, JSON.stringify(r.data));
const deviceId = r.data.id;
r = await api("PATCH", `/api/collections/devices/records/${deviceId}`, { token, json: { name: "Anders" }, headers: S(stamp) });
check("Gerät ändern (auch mit Stempel): abgelehnt", r.status >= 400, String(r.status));
r = await api("DELETE", `/api/collections/devices/records/${deviceId}`, { token });
check("Gerät entfernen ohne Stempel: abgelehnt", r.status === 403, String(r.status));
r = await api("DELETE", `/api/collections/devices/records/${deviceId}`, { token, headers: S(stamp) });
check("Gerät entfernen mit Stempel", r.status === 204, String(r.status));
r = await api("POST", "/api/collections/devices/records", { token, json: dev("Windows-PC", "cred-d"), headers: S(stamp) });
check("Gerät wieder anlegen", r.status === 200, JSON.stringify(r.data));

// --- documents ---
const id = "abcdefghij" + String(Date.now()).slice(-5);
const doc = await newDocKey();
const keyWrap = await lockDocKey(doc, (await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt", "decrypt"])), id);
const meta = await lockJson({ sender: "x" }, doc, id, "meta");
const page = await lockPage(new TextEncoder().encode("hallo"), "image/jpeg", doc, id);
const fakePdf = new Uint8Array([0, 1, 2, 3, ...new TextEncoder().encode("%PDF-1.4 fake")]);
const form = (fields: Record<string, string>, files: [string, Uint8Array, string][]) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  for (const [k, bytes, name] of files) f.append(k, new Blob([bytes], { type: "application/octet-stream" }), name);
  return f;
};
const base = { id, owner: uid, title: "Testbrief", key_wrap: JSON.stringify(keyWrap), meta: JSON.stringify(meta) };
r = await api("POST", "/api/collections/documents/records", { token, form: form(base, [["pages", page, "seite1.bin"]]) });
check("Brief ohne Stempel: abgelehnt", r.status === 403, String(r.status));
r = await api("POST", "/api/collections/documents/records", { token, form: form({ ...base, key_wrap: "false" }, [["pages", page, "seite1.bin"]]), headers: S(stamp) });
check("Brief mit key_wrap=false: abgelehnt", r.status === 400, String(r.status));
r = await api("POST", "/api/collections/documents/records", { token, form: form(base, [["pages", fakePdf, "seite1.bin"]]), headers: S(stamp) });
check("Brief mit unverschlossener Seite: abgelehnt", r.status === 400, String(r.status));
r = await api("POST", "/api/collections/documents/records", { token, form: form(base, [["pages", page, "x.js"]]), headers: S(stamp) });
check("Brief mit Seite x.js: abgelehnt", r.status === 400, String(r.status));
r = await api("POST", "/api/collections/documents/records", { token, form: form({ ...base, ai_status: "done" }, [["pages", page, "seite1.bin"]]), headers: S(stamp) });
check("Brief gleich als gelesen: abgelehnt", r.status === 400, String(r.status));
r = await api("POST", "/api/collections/documents/records", { token, form: form({ ...base, ai_status: "processing" }, [["pages", page, "seite1.bin"]]), headers: S(stamp) });
check("Brief gleich beim Lesen: abgelehnt", r.status === 400, String(r.status));
r = await api("POST", "/api/collections/documents/records", { token, form: form({ ...base, ai_error: "netz" }, [["pages", page, "seite1.bin"]]), headers: S(stamp) });
check("Brief mit fremdem Feld: abgelehnt", r.status === 400, String(r.status));

// Schwärzen (NEXTSTEPS 1): a letter that waits for its black boxes from its first moment
const V0 = (rec: any) => ({ "X-Tresor-Stand": rec.updated });
const waitId = "wartetbrief" + String(Date.now()).slice(-4);
r = await api("POST", "/api/collections/documents/records", { token, form: form({ ...base, id: waitId, ai_status: "waiting" }, [["pages", page, "seite1.bin"]]), headers: S(stamp) });
check("Brief wartet aufs Schwärzen", r.status === 200 && r.data.ai_status === "waiting", JSON.stringify(r.data));
let waiting = r.data;
for (const next of ["processing", "done", "error"]) {
  r = await api("PATCH", `/api/collections/documents/records/${waitId}`, { token, json: { ai_status: next }, headers: { ...S(stamp), ...V0(waiting) } });
  check(`  wartender Brief direkt auf ${next}: abgelehnt`, r.status === 400, String(r.status));
}
r = await api("PATCH", `/api/collections/documents/records/${waitId}`, { token, json: { title: "markiert", meta: JSON.parse(base.meta) }, headers: { ...S(stamp), ...V0(waiting) } });
check("  wartender Brief: Angaben ändern", r.status === 200 && r.data.ai_status === "waiting", JSON.stringify(r.data));
waiting = r.data;
r = await api("PATCH", `/api/collections/documents/records/${waitId}`, { token, json: { ai_status: "pending" }, headers: { ...S(stamp), ...V0(waiting) } });
check("  wartender Brief freigeben (ungelesen)", r.status === 200 && r.data.ai_status === "pending", JSON.stringify(r.data));
waiting = r.data;
r = await api("PATCH", `/api/collections/documents/records/${waitId}`, { token, json: { ai_status: "waiting" }, headers: { ...S(stamp), ...V0(waiting) } });
check("  Brief wieder auf warten", r.status === 200 && r.data.ai_status === "waiting", JSON.stringify(r.data));
r = await api("POST", "/api/collections/documents/records", { token, form: form({ ...base, id: "wartetbriefx" + String(Date.now()).slice(-3), ai_status: "wartet" }, [["pages", page, "seite1.bin"]]), headers: S(stamp) });
check("Brief mit unbekanntem Zustand: abgelehnt", r.status === 400, String(r.status));
// The mark "streng vertraulich" on the server: such a letter waits whenever parts of it may lack black boxes
const confId = "vertraulichb" + String(Date.now()).slice(-3);
r = await api("POST", "/api/collections/documents/records", { token, form: form({ ...base, id: confId, confidential: "true" }, [["pages", page, "seite1.bin"]]), headers: S(stamp) });
check("Vertraulicher Brief wartet von Anfang an", r.status === 200 && r.data.ai_status === "waiting" && r.data.confidential === true, JSON.stringify(r.data));
let conf = r.data;
r = await api("PATCH", `/api/collections/documents/records/${confId}`, { token, json: { ai_status: "pending" }, headers: { ...S(stamp), ...V0(conf) } });
check("  freigeben (ungelesen)", r.status === 200 && r.data.ai_status === "pending", JSON.stringify(r.data));
conf = r.data;
r = await api("PATCH", `/api/collections/documents/records/${confId}`, { token, json: { title: "anders" }, headers: { ...S(stamp), ...V0(conf) } });
check("  Titel ändern: bleibt ungelesen", r.status === 200 && r.data.ai_status === "pending", JSON.stringify(r.data));
conf = r.data;
r = await api("PATCH", `/api/collections/documents/records/${confId}`, { token, form: form({ ai_status: "pending" }, [["pages+", page, "seite2.bin"]]), headers: { ...S(stamp), ...V0(conf) } });
check("  Seite anhängen (auch wenn das Gerät nichts davon weiß): wartet wieder", r.status === 200 && r.data.ai_status === "waiting" && r.data.pages?.length === 2, JSON.stringify(r.data));
const laterId = "spaetervertr" + String(Date.now()).slice(-3);
r = await api("POST", "/api/collections/documents/records", { token, form: form({ ...base, id: laterId }, [["pages", page, "seite1.bin"]]), headers: S(stamp) });
r = await api("PATCH", `/api/collections/documents/records/${laterId}`, { token, json: { ai_status: "done" }, headers: { ...S(stamp), ...V0(r.data) } });
r = await api("PATCH", `/api/collections/documents/records/${laterId}`, { token, json: { confidential: true, ai_status: "done" }, headers: { ...S(stamp), ...V0(r.data) } });
check("Gelesenen Brief als vertraulich markieren: wartet", r.status === 200 && r.data.ai_status === "waiting" && r.data.confidential === true, JSON.stringify(r.data));
r = await api("POST", "/api/collections/documents/records", { token, form: form(base, [["pages", page, "seite1.bin"]]), headers: S(stamp) });
check("Brief mit Stempel", r.status === 200, JSON.stringify(r.data));
let rec = r.data;
check("  neuer Brief steht auf pending", rec.ai_status === "pending", rec.ai_status);

const V = (rec: any) => ({ "X-Tresor-Stand": rec.updated });
r = await api("PATCH", `/api/collections/documents/records/${id}`, { token, json: { title: "neu" }, headers: V(rec) });
check("Ändern ohne Stempel: abgelehnt", r.status === 403, String(r.status));
r = await api("PATCH", `/api/collections/documents/records/${id}`, { token, json: { title: "neu" }, headers: S(stamp) });
check("Ändern ohne Stand: Konflikt", r.status === 409, String(r.status));
r = await api("PATCH", `/api/collections/documents/records/${id}`, { token, json: { title: "neu" }, headers: { ...S(stamp), "X-Tresor-Stand": "2020-01-01 00:00:00.000Z" } });
check("Ändern mit altem Stand: Konflikt", r.status === 409, String(r.status));
r = await api("PATCH", `/api/collections/documents/records/${id}`, { token, json: { title: "neu", ai_status: "done" }, headers: { ...S(stamp), ...V(rec) } });
check("Ändern mit Stempel und Stand", r.status === 200, JSON.stringify(r.data));
const old = rec; rec = r.data;
r = await api("PATCH", `/api/collections/documents/records/${id}`, { token, json: { title: "zweite Ansicht" }, headers: { ...S(stamp), ...V(old) } });
check("Zweite (ältere) Ansicht speichert: Konflikt", r.status === 409, String(r.status));
r = await api("PATCH", `/api/collections/documents/records/${id}`, { token, json: { key_wrap: keyWrap }, headers: { ...S(stamp), ...V(rec) } });
check("key_wrap ändern: abgelehnt", r.status === 400, String(r.status));
r = await api("PATCH", `/api/collections/documents/records/${id}`, { token, json: { meta: { v: 1, iv: "x", ct: "y" } }, headers: { ...S(stamp), ...V(rec) } });
check("meta mit Müll: abgelehnt", r.status === 400, String(r.status));
r = await api("PATCH", `/api/collections/documents/records/${id}`, { token, json: { ai_error: "Unexpected token 'M', Mietvertra" }, headers: { ...S(stamp), ...V(rec) } });
check("ai_error Freitext: abgelehnt", r.status === 400, String(r.status));
r = await api("PATCH", `/api/collections/documents/records/${id}`, { token, json: { ai_error: "openai_429", ai_status: "error" }, headers: { ...S(stamp), ...V(rec) } });
check("ai_error Kurzcode", r.status === 200, JSON.stringify(r.data));
rec = r.data;
// The mark "Lesen begonnen" (read-letter.ts, Prüfrunde 5)
r = await api("PATCH", `/api/collections/documents/records/${id}`, { token, json: { ai_error: "abgebrochen", ai_status: "processing" }, headers: { ...S(stamp), ...V(rec) } });
check("Merker Lesen begonnen", r.status === 200 && r.data.ai_status === "processing", JSON.stringify(r.data));
rec = r.data;
r = await api("PATCH", `/api/collections/documents/records/${id}`, { token, form: form({}, [["pages", page, "seite9.bin"]]), headers: { ...S(stamp), ...V(rec) } });
check("Seiten ersetzen: abgelehnt", r.status === 400, String(r.status) + JSON.stringify(r.data));
r = await api("PATCH", `/api/collections/documents/records/${id}`, { token, json: { "pages-": [rec.pages[0]] }, headers: { ...S(stamp), ...V(rec) } });
check("Seite entfernen: abgelehnt", r.status === 400, String(r.status));
r = await api("PATCH", `/api/collections/documents/records/${id}`, { token, form: form({}, [["+pages", page, "seite0.bin"]]), headers: { ...S(stamp), ...V(rec) } });
check("Seite vorne einfügen: abgelehnt", r.status === 400, String(r.status) + JSON.stringify(r.data));
r = await api("PATCH", `/api/collections/documents/records/${id}`, { token, form: form({}, [["pages+", fakePdf, "seite2.bin"]]), headers: { ...S(stamp), ...V(rec) } });
check("Unverschlossene Seite anhängen: abgelehnt", r.status === 400, String(r.status));
r = await api("PATCH", `/api/collections/documents/records/${id}`, { token, form: form({}, [["pages+", page, "seite2.bin"]]), headers: { ...S(stamp), ...V(rec) } });
check("Verschlossene Seite anhängen", r.status === 200 && r.data.pages?.length === 2, String(r.status) + JSON.stringify(r.data));
rec = r.data;

// --- file download headers ---
const ft = await api("POST", "/api/files/token", { token });
const file = await fetch(`${BASE}/api/files/documents/${id}/${rec.pages[0]}?token=${ft.data.token}`);
const fileBody = await file.text(); if (file.status !== 200) console.log("Datei-Abruf:", file.status, fileBody.slice(0, 300));
check("Seiten-Datei: Cache-Control private, no-store", file.headers.get("cache-control") === "private, no-store", String(file.headers.get("cache-control")));
check("Seiten-Datei: CSP sandbox", (file.headers.get("content-security-policy") ?? "").startsWith("sandbox"), String(file.headers.get("content-security-policy")));
check("Seiten-Datei: octet-stream", file.headers.get("content-type") === "application/octet-stream", String(file.headers.get("content-type")));

// --- delete / Papierkorb ---
r = await api("DELETE", `/api/collections/documents/records/${id}`, { token, headers: S(stamp) });
check("Löschen außerhalb des Papierkorbs: abgelehnt", r.status === 404 || r.status === 400 || r.status === 403, String(r.status));
r = await api("PATCH", `/api/collections/documents/records/${id}`, { token, json: { trashed: new Date().toISOString().replace("T", " ") }, headers: { ...S(stamp), ...V(rec) } });
check("In den Papierkorb", r.status === 200 && !!r.data.trashed, JSON.stringify(r.data));
rec = r.data;
r = await api("DELETE", `/api/collections/documents/records/${id}`, { token });
check("Endgültig löschen ohne Stempel: abgelehnt", r.status === 403, String(r.status));
r = await api("DELETE", `/api/collections/documents/records/${id}`, { token, headers: S(stamp) });
check("Endgültig löschen ohne Stand: abgelehnt", r.status === 409, String(r.status));
r = await api("DELETE", `/api/collections/documents/records/${id}`, { token, headers: { ...S(stamp), "X-Tresor-Stand": "2000-01-01 00:00:00.000Z" } });
check("Endgültig löschen aus altem Stand: abgelehnt", r.status === 409, String(r.status));
r = await api("DELETE", `/api/collections/documents/records/${id}`, { token, headers: { ...S(stamp), ...V(rec) } });
check("Endgültig löschen mit Stempel", r.status === 204, String(r.status));

// --- Notfallmappe and Lebenszeichen (pb_hooks/notfall.pb.js) ---
const NF = "/api/tresor/notfall";
r = await api("GET", NF, { token });
check("Mappe lesen ohne Stempel: abgelehnt", r.status === 403, String(r.status));
r = await api("GET", NF, { token, headers: S(wrongStamp) });
check("Mappe lesen mit falschem Stempel: abgelehnt", r.status === 403, String(r.status));
r = await api("GET", NF, { headers: S(stamp) });
check("Mappe lesen ohne Anmeldung: abgelehnt", r.status === 401, String(r.status));
r = await api("GET", NF, { token, headers: S(stamp) });
check("Mappe lesen mit Stempel (noch leer)", r.status === 200 && r.data.exists === false, JSON.stringify(r.data));
r = await api("GET", `/api/collections/notfall/records`, { token });
check("Mappe über die normale API: nicht lesbar", r.status === 403 || r.status === 404 || (r.status === 200 && r.data.items.length === 0), String(r.status));
// Every change of the owner's sends the counter it was made on (Prüfrunde 3, A4).
let nfStand = 0;
const nf = async (json: Record<string, unknown>, headers: Record<string, string> = S(stamp)) => {
  const res = await api("POST", NF, { token, json: { stand: nfStand, ...json }, headers });
  if (res.status === 200) nfStand = res.data.stand;
  return res;
};
r = await nf({ anweisungen: "x" }, {});
check("Mappe ändern ohne Stempel: abgelehnt", r.status === 403, String(r.status));
r = await nf({ aktiv: true, name: "Test" });
check("Einschalten ohne Vertrauensperson: abgelehnt", r.status === 400, String(r.status));
r = await nf({ personen: [{ name: "A", mail: "a@b.de\nBcc: x@evil.example" }], personen_vorher: [] });
check("Vertrauensperson mit Zeilenumbruch in der Mail: abgelehnt", r.status === 400, String(r.status));
r = await nf({ name: "Test\r\nBcc: x" });
check("Name mit Zeilenumbruch: abgelehnt", r.status === 400, String(r.status));
r = await nf({ zuletzt_da: "2099-01-01 00:00:00.000Z" });
check("Lebenszeichen-Zeit selbst setzen: abgelehnt", r.status === 400, String(r.status));
r = await nf({ test_bis: "2099-01-01 00:00:00.000Z" });
check("Testmodus-Ende selbst setzen: abgelehnt", r.status === 400, String(r.status));
r = await nf({ personen: [1, 2, 3, 4, 5, 6].map((i) => ({ name: "P" + i, mail: `p${i}@b.de` })), personen_vorher: [] });
check("Mehr als 5 Vertrauenspersonen: abgelehnt", r.status === 400, String(r.status));
r = await nf({ aktiv: true, name: "Test Person", personen: [{ name: "Anna", mail: "anna@beispiel.de" }], personen_vorher: [], anweisungen: "Zeile 1\nZeile 2",
  eintraege: [{ id: "eintrag0001", bereich: "contracts", name: "X", nummern: [{ art: "Kundennr.", wert: "K 1" }], notiz: "" }] });
check("Mappe einschalten mit Stempel", r.status === 200 && r.data.aktiv === true && r.data.personen.length === 1 && !!r.data.zuletzt_da, JSON.stringify(r.data));
check("  Liste für die Mail schreibt der Server aus den Einträgen", r.data.liste === "Verträge\n- X\n  Kundennr. K 1" && r.data.eintraege.length === 1, JSON.stringify(r.data.liste));
r = await nf({ liste: "Verträge\n- Fremd" });
check("Liste direkt setzen: abgelehnt", r.status === 400, String(r.status));
r = await nf({ eintraege: [{ id: "eintrag0002", bereich: "bank", name: "Bank", nummern: [{ art: "Kundennr.", wert: "DE89 3704 0044 0532 0130 00" }], notiz: "" }] });
check("Eintrag mit IBAN: abgelehnt", r.status === 400, String(r.status));
r = await nf({ eintraege: [{ id: "eintrag0002", bereich: "bank", name: "Bank", nummern: [{ art: "PIN", wert: "1234" }], notiz: "" }] });
check("Eintrag mit fremder Nummern-Art: abgelehnt", r.status === 400, String(r.status));
r = await nf({ ausgeblendet: ["add|contracts|vodafone|k1"] });
check("Ausgeblendete Vorschläge offen statt verschlossen: abgelehnt", r.status === 400, String(r.status));
r = await nf({ ausgeblendet: { v: 1, iv: "AAAAAAAAAAAAAAAA", ct: "AAAAAAAAAAAAAAAAAAAAAAAA" } });
check("Ausgeblendete Vorschläge verschlossen gespeichert", r.status === 200 && r.data.ausgeblendet?.v === 1 && r.data.liste === "Verträge\n- X\n  Kundennr. K 1", JSON.stringify(r.data.ausgeblendet));
const seen1 = r.data.zuletzt_da;
r = await nf({ testmodus: true });
check("Testmodus ohne Test-Adresse: abgelehnt", r.status === 400, String(r.status));
r = await nf({ testmodus: true, test_mail: "anna@beispiel.de" });
check("Testmodus an eine Vertrauensperson: abgelehnt", r.status === 400, String(r.status));
r = await nf({ testmodus: true, test_mail: "zweit@beispiel.de" });
check("Testmodus mit Test-Adresse", r.status === 200 && r.data.testmodus === true && !!r.data.test_bis, JSON.stringify(r.data));
r = await nf({ aktiv: false });
check("Ausschalten, solange der Testmodus läuft: abgelehnt", r.status === 400, String(r.status));
r = await nf({ testmodus: false });
check("Testmodus aus", r.status === 200 && r.data.testmodus === false && r.data.test_bis === "", JSON.stringify(r.data));
r = await api("GET", NF, { token, headers: S(stamp) });
check("  Mappe gespeichert (Texte, Person)", r.status === 200 && r.data.anweisungen === "Zeile 1\nZeile 2" && r.data.personen[0].mail === "anna@beispiel.de", JSON.stringify(r.data));
check("Vorhandene Anweisungen ergeben weiterhin den Standardtext", r.data.mail_text === null);
r = await nf({ personen: [], personen_vorher: [] });
check("  Vertrauenspersonen aus altem Stand (alter Tab): abgelehnt", r.status === 409, String(r.status));
r = await nf({ personen: [] });
check("  Vertrauenspersonen ohne bisherigen Stand: abgelehnt", r.status === 409, String(r.status));
r = await nf({ mail_text: "Eigener Text" }, {});
check("Mailtext ändern ohne Stempel: abgelehnt", r.status === 403, String(r.status));
r = await nf({ mail_text_custom: true });
check("Internen Mailtext-Stand direkt setzen: abgelehnt", r.status === 400, String(r.status));
const editedMail = await nf({ mail_text: "Hallo [Kontaktname],\r\nText." });
check("Vollständiger Mailtext mit Stempel gespeichert", editedMail.status === 200 && editedMail.data.mail_text === "Hallo [Kontaktname],\nText.");
r = await nf({ mail_subject: "Mein Betreff\nWeitere Zeile" });
check("Betreff mit Zeilenumbruch: abgelehnt", r.status === 400, String(r.status));
r = await nf({ mail_subject: " Mein eigener Betreff " });
check("Betreff separat speichern", r.status === 200 && r.data.mail_subject === "Mein eigener Betreff" &&
  r.data.mail_text === "Hallo [Kontaktname],\nText.");
const saves = await Promise.all([
  nf({ mail_text: "" }),
  api("POST", "/api/tresor/lebenszeichen", { token, headers: S(stamp) }),
]);
r = await api("GET", NF, { token, headers: S(stamp) });
check("Leerer eigener Text, Liste und Lebenszeichen bleiben bei parallelem Speichern erhalten",
  saves.every((response) => response.status === 200) && r.status === 200 && r.data.mail_text === "" &&
  r.data.mail_subject === "Mein eigener Betreff" && r.data.liste === "Verträge\n- X\n  Kundennr. K 1" && r.data.anweisungen === "Zeile 1\nZeile 2");
r = await nf({ mail_subject: "" });
check("Aus dem leeren Betreff folgt wieder der Standard", r.status === 200 && r.data.mail_subject === "" && r.data.mail_text === "");
r = await nf({ mail_text: null }, {});
check("Vorschlag wiederherstellen ohne Stempel: abgelehnt", r.status === 403, String(r.status));
r = await nf({ mail_text: null });
check("Vorschlag wiederherstellen: eigener Text weg, Standardtext gilt", r.status === 200 && r.data.mail_text === null);
{
  const before = nfStand;
  r = await api("POST", NF, { token, json: { stand: before - 1, mail_subject: "Alter Tab" }, headers: S(stamp) });
  check("Mappe aus altem Stand (alter Tab): abgelehnt", r.status === 409, String(r.status));
  r = await api("POST", NF, { token, json: { mail_subject: "Ohne Stand" }, headers: S(stamp) });
  check("Mappe ohne Stand: abgelehnt", r.status === 409, String(r.status));
  r = await api("POST", NF, { token, json: { eintraege: [] }, headers: S(stamp) });
  check("Einträge ohne Stand (alter Tab): abgelehnt", r.status === 409, String(r.status));
  await api("POST", "/api/tresor/lebenszeichen", { token, headers: S(stamp) });
  r = await api("GET", NF, { token, headers: S(stamp) });
  check("Lebenszeichen ändert den Stand nicht", r.status === 200 && r.data.stand === before && r.data.mail_subject === "", JSON.stringify(r.data.stand));
}
r = await api("POST", "/api/tresor/lebenszeichen", { token });
check("Lebenszeichen ohne Stempel: abgelehnt", r.status === 403, String(r.status));
await new Promise((res) => setTimeout(res, 1100));
r = await api("POST", "/api/tresor/lebenszeichen", { token, headers: S(stamp) });
check("Lebenszeichen mit Stempel: Zeit vom Server, später als vorher", r.status === 200 && r.data.zuletzt_da > seen1, JSON.stringify(r.data));

// --- backup status (pb_hooks/backup.pb.js) ---
r = await api("GET", "/api/tresor/backup");
check("Backup-Stand ohne Anmeldung: abgelehnt", r.status === 401, String(r.status));
r = await api("GET", "/api/tresor/backup", { token });
check("Backup-Stand ohne Stempel: abgelehnt", r.status === 403, String(r.status));
r = await api("GET", "/api/tresor/backup", { token, headers: S(wrongStamp) });
check("Backup-Stand mit falschem Stempel: abgelehnt", r.status === 403, String(r.status));
r = await api("GET", "/api/tresor/backup", { token, headers: S(stamp) });
const bs = r.data?.status;
check("Backup-Stand mit Stempel: nur die bekannten Felder", r.status === 200 && (bs === null ||
  (Object.keys(bs).sort().join() === "last_ok,off,ok,retention,target,tried" && typeof bs.ok === "boolean" && typeof bs.target === "string")), JSON.stringify(r.data));

// --- Eigene Ordner (vaults.own_folders, locked names) ---
{
  const dataKey = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt", "decrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, dataKey, new TextEncoder().encode("[]")));
  const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64url");
  const wrap = { v: 1, iv: b64(iv), ct: b64(ct) };
  r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { own_folders: wrap } });
  check("Eigene Ordner ohne Stempel: abgelehnt", r.status === 403, String(r.status));
  r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { own_folders: [{ id: "aaaaaaaa", name: "offen" }] }, headers: S(stamp) });
  check("Eigene Ordner unverschlossen: abgelehnt", r.status === 400, String(r.status));
  const before = (await api("GET", `/api/collections/vaults/records/${vaultId}`, { token })).data.updated;
  r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { own_folders: wrap }, headers: S(stamp) });
  check("Eigene Ordner verschlossen mit Stempel", r.status === 200, JSON.stringify(r.data).slice(0, 200));
  // Own instructions for the AI: like the key, only locked and only with the Stempel.
  r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { ai_notes: wrap } });
  check("KI-Anweisungen ohne Stempel: abgelehnt", r.status === 403, String(r.status));
  r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { ai_notes: "Gehaltsabrechnung [Monat]" }, headers: S(stamp) });
  check("KI-Anweisungen unverschlossen: abgelehnt", r.status === 400, String(r.status));
  r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { ai_notes: wrap }, headers: S(stamp) });
  check("KI-Anweisungen verschlossen mit Stempel", r.status === 200 && r.data.ai_notes?.ct === wrap.ct, JSON.stringify(r.data).slice(0, 200));
  r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { ai_notes: null }, headers: S(stamp) });
  check("KI-Anweisungen löschen mit Stempel", r.status === 200 && !r.data.ai_notes, String(r.status));
  // Stichwort for the mail import (SPLIT): the same rules (Prüfrunde 5).
  r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { mail_split: wrap } });
  check("Stichwort ohne Stempel: abgelehnt", r.status === 403, String(r.status));
  r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { mail_split: "SPLIT" }, headers: S(stamp) });
  check("Stichwort unverschlossen: abgelehnt", r.status === 400, String(r.status));
  r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { mail_split: wrap }, headers: S(stamp) });
  check("Stichwort verschlossen mit Stempel", r.status === 200 && r.data.mail_split?.ct === wrap.ct, JSON.stringify(r.data).slice(0, 200));
  r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { mail_split: null }, headers: S(stamp) });
  check("Stichwort löschen mit Stempel", r.status === 200 && !r.data.mail_split, String(r.status));
  // Stichwort for confidential mails (Schwärzen, Schritt 5): the same rules.
  r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { mail_secret: wrap } });
  check("Geheim-Stichwort ohne Stempel: abgelehnt", r.status === 403, String(r.status));
  r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { mail_secret: "GEHEIM" }, headers: S(stamp) });
  check("Geheim-Stichwort unverschlossen: abgelehnt", r.status === 400, String(r.status));
  r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { mail_secret: wrap }, headers: S(stamp) });
  check("Geheim-Stichwort verschlossen mit Stempel", r.status === 200 && r.data.mail_secret?.ct === wrap.ct, JSON.stringify(r.data).slice(0, 200));
  r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { mail_secret: null }, headers: S(stamp) });
  check("Geheim-Stichwort löschen mit Stempel", r.status === 200 && !r.data.mail_secret, String(r.status));
  r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { own_folders: wrap }, headers: { ...S(stamp), "X-Tresor-Stand": before } });
  check("Eigene Ordner aus altem Stand (zweites Gerät): abgelehnt", r.status === 409, String(r.status));
  r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token, json: { ai_key: null }, headers: { ...S(stamp), "X-Tresor-Stand": "" } });
  check("Tresor ändern ohne Stand: abgelehnt", r.status === 409, String(r.status));
}

// --- Mail senders and deadline recipients only with the Stempel (Prüfrunde 3, C2) ---
{
  r = await api("GET", `/api/collections/vaults/records/${vaultId}`, { token });
  check("Tresor lesen ohne Stempel: Absender und Frist-Empfänger ausgeblendet", r.status === 200 &&
    !("mail_senders" in r.data) && !("mail_sender" in r.data) && !("deadline_reminder_recipients" in r.data), JSON.stringify(Object.keys(r.data ?? {})));
  r = await api("GET", `/api/collections/vaults/records/${vaultId}`, { token, headers: S(wrongStamp) });
  check("Tresor lesen mit falschem Stempel: ausgeblendet", r.status === 200 && !("mail_senders" in r.data));
  r = await api("GET", `/api/collections/vaults/records/${vaultId}`, { token, headers: S(stamp) });
  check("Tresor lesen mit Stempel: Absender und Frist-Empfänger sichtbar", r.status === 200 &&
    "mail_senders" in r.data && "deadline_reminder_recipients" in r.data, JSON.stringify(Object.keys(r.data ?? {})));
  // Searching by them would tell yes/no letter by letter (Prüfrunde 4): refused, also with the Stempel.
  const q = (s: string) => encodeURIComponent(s);
  for (const [label, path] of [
    ["Filter auf Absender", `/api/collections/vaults/records?filter=${q("mail_sender~'a'")}`],
    ["Filter auf Absender-Liste", `/api/collections/vaults/records?filter=${q("mail_senders~'a'")}`],
    ["Filter auf Frist-Empfänger", `/api/collections/vaults/records?filter=${q("deadline_reminder_recipients~'a'")}`],
    ["Filter über eine andere Sammlung", `/api/collections/documents/records?filter=${q("@collection.vaults.mail_senders~'a'")}`],
    ["Sortieren nach Absender", `/api/collections/vaults/records?sort=mail_sender`],
    ["Filter in Großbuchstaben", `/api/collections/vaults/records?filter=${q("MAIL_SENDER~'a'")}`],
  ]) {
    r = await api("GET", path, { token, headers: S(stamp) });
    check(`${label}: abgelehnt`, r.status === 400 && /nicht gesucht/.test(r.data?.message ?? ""), `${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
  }
  r = await api("GET", `/api/collections/vaults/records?filter=${q(`owner='${uid}'`)}`, { token });
  check("Gewöhnlicher Filter geht weiter", r.status === 200 && r.data.items?.length === 1, String(r.status));
}

// --- Freigabe per QR (Stück 3, pb_hooks/freigabe.pb.js) ---
{
  const FG = "/api/tresor/freigabe";
  r = await api("POST", FG, { json: { name: "x" } });
  check("Freigabe anfragen ohne Anmeldung: abgelehnt", r.status === 401, String(r.status));
  r = await api("POST", FG, { token, json: { name: "Windows-PC<script>" } });
  check("Freigabe anfragen (nur Anmeldung, ohne Stempel)", r.status === 200 && /^[a-z0-9]{15}$/.test(r.data.id), JSON.stringify(r.data));
  const reqId: string = r.data.id;
  r = await api("GET", `${FG}/${reqId}`, { token });
  check("  Anfrage lesen: Name bereinigt, noch keine Antwort", r.status === 200 && r.data.name === "Windows-PCscript" && r.data.answered === false && r.data.wrap === null, JSON.stringify(r.data));
  const asking = await newPairingKeys();
  const pwrap = await lockForPairing(key, asking.pub, uid, reqId);
  r = await api("POST", `${FG}/${reqId}`, { token, json: { wrap: pwrap } });
  check("Freigabe beantworten ohne Stempel: abgelehnt", r.status === 403, String(r.status));
  r = await api("POST", `${FG}/${reqId}`, { token, json: { wrap: pwrap }, headers: S(wrongStamp) });
  check("Freigabe beantworten mit falschem Stempel: abgelehnt", r.status === 403, String(r.status));
  r = await api("POST", `${FG}/${reqId}`, { token, json: { wrap: { ...pwrap, extra: 1 } }, headers: S(stamp) });
  check("Freigabe mit Zusatzfeld in der Kopie: abgelehnt", r.status === 400, String(r.status));
  r = await api("POST", `${FG}/${reqId}`, { token, json: { wrap: pwrap, name: "y" }, headers: S(stamp) });
  check("Freigabe mit Zusatzfeld: abgelehnt", r.status === 400, String(r.status));
  r = await api("POST", `${FG}/abcdefghijklmno`, { token, json: { wrap: pwrap }, headers: S(stamp) });
  check("Freigabe für unbekannte Anfrage: 404", r.status === 404, String(r.status));
  r = await api("POST", `${FG}/${reqId}`, { token, json: { wrap: pwrap }, headers: S(stamp) });
  check("Freigabe beantworten mit Stempel", r.status === 200, JSON.stringify(r.data));
  r = await api("POST", `${FG}/${reqId}`, { token, json: { wrap: pwrap }, headers: S(stamp) });
  check("  zweite Antwort auf dieselbe Anfrage: abgelehnt", r.status === 400, String(r.status));
  r = await api("GET", `${FG}/${reqId}`, { token });
  let opened = false;
  try { opened = r.status === 200 && equalBytes(await openPairing(r.data.wrap, asking.privateKey, uid, reqId), key); } catch { opened = false; }
  check("  fragendes Gerät holt die Kopie und öffnet sie", opened, JSON.stringify(r.data));
  r = await api("GET", `${FG}/${reqId}`, { token });
  check("  Kopie gibt es nur einmal (danach 404)", r.status === 404, String(r.status));
  const ids: string[] = [];
  for (let i = 0; i < 4; i++) ids.push((await api("POST", FG, { token, json: { name: "n" + i } })).data.id);
  r = await api("GET", `${FG}/${ids[0]}`, { token });
  check("Höchstens 3 offene Anfragen: die älteste fällt weg", r.status === 404, String(r.status));
  r = await api("GET", `${FG}/${ids[3]}`, { token });
  check("  neueste Anfrage bleibt", r.status === 200, String(r.status));
  r = await api("DELETE", `${FG}/${ids[3]}`, { token });
  r = await api("GET", `${FG}/${ids[3]}`, { token });
  check("Anfrage abbrechen: danach 404", r.status === 404, String(r.status));
  // another account must not see or answer this account's requests (optional: TRESOR_OTHER_EMAIL plus
  // TRESOR_OTHER_PWFILE; without them the dev account from config/, but never against another local copy)
  try {
    const devLogin: Record<string, string> = process.env.TRESOR_OTHER_EMAIL
      ? { email: process.env.TRESOR_OTHER_EMAIL, password: readFileSync(process.env.TRESOR_OTHER_PWFILE ?? "", "utf8").trim() }
      : process.env.TRESOR_BASE
        ? (() => { throw new Error("no second account"); })()
        : Object.fromEntries(readFileSync(new URL("../../config/dev-login.txt", import.meta.url), "utf8")
          .replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]));
    const dev = await api("POST", "/api/collections/users/auth-with-password", { json: { identity: devLogin.email, password: devLogin.password } });
    if (dev.status === 200 && dev.data.record.id !== uid) {
      r = await api("GET", `${FG}/${ids[2]}`, { token: dev.data.token });
      check("Fremdes Konto sieht die Anfrage nicht", r.status === 404, String(r.status));
      r = await api("DELETE", `${FG}/${ids[2]}`, { token: dev.data.token });
      r = await api("GET", `${FG}/${ids[2]}`, { token });
      check("  und kann sie nicht abbrechen", r.status === 200, String(r.status));
    } else console.log("(Fremdes-Konto-Prüfung übersprungen: zweites Konto nicht anmeldbar)");
  } catch {
    console.log("(Fremdes-Konto-Prüfung übersprungen: kein zweites Konto, TRESOR_OTHER_EMAIL und TRESOR_OTHER_PWFILE setzen)");
  }
  // other way round: this device answers its own request with a copy locked by the QR secret
  r = await api("POST", FG, { token, json: { name: "Neues Gerät" } });
  const tId: string = r.data.id;
  const secret = newTransferSecret();
  r = await api("POST", `${FG}/${tId}`, { token, json: { wrap: await lockForTransfer(key, secret, uid, tId) }, headers: S(stamp) });
  check("Neues Gerät: Kopie mit QR-Geheimnis hinterlegen", r.status === 200, JSON.stringify(r.data));
  r = await api("GET", `${FG}/${tId}?peek=1`, { token });
  check("  Nachsehen (peek) zeigt beantwortet, aber keine Kopie", r.status === 200 && r.data.answered === true && r.data.wrap === null, JSON.stringify(r.data));
  r = await api("GET", `${FG}/${tId}`, { token });
  let tOpened = false;
  try { tOpened = r.status === 200 && equalBytes(await openTransfer(r.data.wrap, secret, uid, tId), key); } catch { tOpened = false; }
  check("  neues Gerät holt die Kopie und öffnet sie", tOpened, JSON.stringify(r.data));
  r = await api("GET", `${FG}/${tId}?peek=1`, { token });
  check("  danach ist sie weg (auch für peek)", r.status === 404, String(r.status));
  r = await api("GET", "/api/collections/freigaben/records", { token });
  check("Tabelle freigaben über die normale API gesperrt", r.status === 403 || (r.status === 200 && r.data.items.length === 0), String(r.status));
}

// --- password change ---
const newPw = (await import("node:crypto")).randomBytes(18).toString("base64url");
r = await api("PATCH", `/api/collections/users/records/${uid}`, { token, json: { oldPassword: pw, password: newPw, passwordConfirm: newPw } });
check("Passwort ändern ohne Stempel: abgelehnt", r.status === 403, String(r.status));
r = await api("PATCH", `/api/collections/users/records/${uid}`, { token, json: { oldPassword: pw, password: newPw, passwordConfirm: newPw, emailVisibility: true }, headers: S(stamp) });
check("Passwort ändern mit Zusatzfeld: abgelehnt", r.status === 400, String(r.status));
r = await api("PATCH", `/api/collections/users/records/${uid}`, { token, json: { oldPassword: "falsch-falsch-falsch", password: newPw, passwordConfirm: newPw }, headers: S(stamp) });
check("Passwort ändern mit falschem alten Passwort: abgelehnt", r.status === 400, String(r.status));
r = await api("PATCH", `/api/collections/users/records/${uid}`, { token, json: { oldPassword: pw, password: newPw, passwordConfirm: newPw }, headers: S(stamp) });
check("Passwort ändern mit Stempel", r.status === 200, JSON.stringify(r.data));
check("  Prüfwerte der Mail-Links stehen nie in einer Antwort", r.status === 200 && !("reset_check" in r.data) && !("email_check" in r.data), JSON.stringify(Object.keys(r.data ?? {})));
if (r.status === 200) { pw = newPw; writeFileSync(pwFile, newPw); }
r = await api("POST", "/api/collections/users/auth-refresh", { token });
check("  alte Anmeldung danach ungültig", r.status === 401, String(r.status));
auth = await login(pw);
check("  Anmeldung mit neuem Passwort", auth.status === 200, String(auth.status));

// --- Anmeldeadresse ändern, Passwort vergessen (pb_hooks/konto.pb.js) ---
// Locally devuser.pb.js writes every mail to pb_data/dev-mails instead of sending it.
// Another local copy: set TRESOR_DATA_DIR to its --dir folder.
// Note: per IP only 3 mail requests per hour; restart the local PocketBase before a second run.
{
  const { readdirSync } = await import("node:fs");
  const { pathToFileURL } = await import("node:url");
  const MAILS = process.env.TRESOR_DATA_DIR
    ? pathToFileURL(process.env.TRESOR_DATA_DIR.replace(/[\\/]*$/, "/dev-mails/"))
    : new URL("../../pb_data/dev-mails/", import.meta.url);
  const mailsNow = () => { try { return readdirSync(MAILS).sort(); } catch { return []; } };
  // PocketBase sends the reset mail in the background (same answer whether the address exists): wait a little.
  const newMail = async (before: string[]) => {
    for (let i = 0; i < 20; i++) {
      const name = mailsNow().filter((f) => !before.includes(f)).pop();
      if (name) return JSON.parse(readFileSync(new URL(name, MAILS), "utf8")) as { to: string[]; subject: string; html: string };
      await new Promise((res) => setTimeout(res, 150));
    }
    return null;
  };
  // Prüfrunde 6: the link carries a random value after the token that stands only in the mail.
  const linkFrom = (html: string, kind: string) => {
    const m = html.match(new RegExp(`/#/${kind}/([A-Za-z0-9._-]+)/([A-Za-z0-9]{40})"`));
    return { token: m?.[1] ?? "", check: m?.[2] ?? "" };
  };
  token = auth.data.token;
  const newEmail = EMAIL.replace("@", "-neu@");

  let before = mailsNow();
  r = await api("POST", "/api/collections/users/request-email-change", { token, json: { newEmail } });
  check("Adresse ändern ohne Stempel: abgelehnt", r.status === 403, String(r.status));
  r = await api("POST", "/api/collections/users/request-email-change", { json: { newEmail } });
  check("Adresse ändern ohne Anmeldung: abgelehnt", r.status === 401, String(r.status));
  r = await api("POST", "/api/collections/users/request-email-change", { token, json: { newEmail: "kein-name" }, headers: S(stamp) });
  check("Adresse ändern: nur echte Mail-Adressen", r.status === 400, String(r.status));
  r = await api("POST", "/api/collections/users/request-email-change", { token, json: { newEmail }, headers: S(stamp) });
  check("Adresse ändern mit Stempel: Link verschickt", r.status === 204, JSON.stringify(r.data));
  let m = await newMail(before);
  const { token: changeToken, check: changeCheck } = linkFrom(m?.html ?? "", "adresse");
  check("  Mail geht an die neue Adresse, Link mit Zufallswert führt in die App", m?.to[0] === newEmail && !!changeToken && !!changeCheck && m.subject.includes("Anmeldeadresse"), JSON.stringify(m));
  check("  bis zur Bestätigung gilt die alte Adresse", (await login(pw)).status === 200);
  r = await api("POST", "/api/collections/users/confirm-email-change", { json: { token: changeToken, check: changeCheck, password: "falsch-falsch-falsch" } });
  check("Bestätigen mit falschem Passwort: abgelehnt", r.status === 400, String(r.status));
  r = await api("POST", "/api/collections/users/confirm-email-change", { json: { token: changeToken, password: pw } });
  check("Bestätigen ohne den Zufallswert aus der Mail: abgelehnt", r.status === 400 && /Link abgelaufen/.test(JSON.stringify(r.data)), String(r.status) + JSON.stringify(r.data));
  before = mailsNow();
  r = await api("POST", "/api/collections/users/confirm-email-change", { json: { token: changeToken, check: changeCheck, password: pw } });
  check("Bestätigen mit Passwort", r.status === 204, JSON.stringify(r.data));
  const oldEmail = EMAIL;
  // Prüfrunde 5: the address valid until now hears of the change; the link counts only once.
  m = await newMail(before);
  check("  Hinweis-Mail an die alte Adresse", m?.to[0] === oldEmail && m.subject.includes("Anmeldeadresse geändert") && m.html.includes(newEmail), JSON.stringify(m));
  r = await api("POST", "/api/collections/users/confirm-email-change", { json: { token: changeToken, check: changeCheck, password: pw } });
  check("  Adress-Link nur einmal benutzbar", r.status === 400, String(r.status));
  EMAIL = newEmail;
  check("  Anmeldung mit neuer Adresse", (auth = await login(pw)).status === 200, String(auth.status));
  r = await api("POST", "/api/collections/users/auth-with-password", { json: { identity: oldEmail, password: pw } });
  check("  alte Adresse geht nicht mehr", r.status === 400, String(r.status));
  r = await api("POST", "/api/collections/users/auth-refresh", { token });
  console.log(`     (Hinweis: alte Anmeldung nach dem Adresswechsel: ${r.status === 200 ? "gilt weiter" : "ungültig"})`);

  before = mailsNow();
  r = await api("POST", "/api/collections/users/request-password-reset", { json: { email: "niemand@tresor.test" } });
  check("Passwort vergessen, unbekannte Adresse: gleiche Antwort, keine Mail", r.status === 204 && (await newMail(before)) === null, String(r.status));
  r = await api("POST", "/api/collections/users/request-password-reset", { json: { email: newEmail } });
  m = await newMail(before);
  const { token: resetToken, check: resetCheck } = linkFrom(m?.html ?? "", "passwort");
  check("Passwort vergessen: Link mit Zufallswert an die Anmeldeadresse", r.status === 204 && m?.to[0] === newEmail && !!resetToken && !!resetCheck, JSON.stringify(m));
  // Prüfrunde 5, Fund 6: a link made with the secrets from a copy of the database. First the real link is signed
  // again the same way (proves the key is right), then the same link with another expiry: well signed, but the
  // server never sent it.
  {
    const { createHmac, randomBytes } = await import("node:crypto");
    const { fileURLToPath } = await import("node:url");
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(fileURLToPath(new URL("../data.db", MAILS)), { readOnly: true });
    const secret = JSON.parse(String((db.prepare("SELECT options FROM _collections WHERE name = 'users'").get() as { options: string }).options)).passwordResetToken.secret;
    const tokenKey = String((db.prepare("SELECT tokenKey FROM users WHERE email = ?").get(newEmail) as { tokenKey: string }).tokenKey);
    db.close();
    const [head, payload] = resetToken.split(".");
    const sign = (h: string, p: string) => `${h}.${p}.${createHmac("sha256", tokenKey + secret).update(`${h}.${p}`).digest("base64url")}`;
    check("  Link mit den Geheimnissen aus der Datenbank nachgebaut", sign(head, payload) === resetToken);
    // Prüfrunde 6: exactly the link on its way, rebuilt like this, but without the random value from the mail.
    const probe = randomBytes(18).toString("base64url");
    r = await api("POST", "/api/collections/users/confirm-password-reset", { json: { token: sign(head, payload), password: probe, passwordConfirm: probe } });
    check("  genau nachgebauter Link ohne den Zufallswert aus der Mail: abgelehnt", r.status === 400 && /Link abgelaufen/.test(JSON.stringify(r.data)), String(r.status) + JSON.stringify(r.data));
    r = await api("POST", "/api/collections/users/confirm-password-reset", { json: { token: sign(head, payload), check: "x".repeat(40), password: probe, passwordConfirm: probe } });
    check("  mit erfundenem Zufallswert: abgelehnt", r.status === 400 && /Link abgelaufen/.test(JSON.stringify(r.data)), String(r.status) + JSON.stringify(r.data));
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    const forged = sign(head, Buffer.from(JSON.stringify({ ...claims, exp: claims.exp - 1 })).toString("base64url"));
    const probePw = randomBytes(18).toString("base64url");
    r = await api("POST", "/api/collections/users/confirm-password-reset", { json: { token: forged, check: resetCheck, password: probePw, passwordConfirm: probePw } });
    check("  nachgebauter, nie verschickter Link: abgelehnt (Prüfwert)", r.status === 400 && /Link abgelaufen/.test(JSON.stringify(r.data)), String(r.status) + JSON.stringify(r.data));
  }
  const resetPw = (await import("node:crypto")).randomBytes(18).toString("base64url");
  r = await api("POST", "/api/collections/users/confirm-password-reset", { json: { token: resetToken, check: resetCheck, password: "kurz12345", passwordConfirm: "kurz12345" } });
  check("Neues Passwort unter 10 Zeichen: abgelehnt", r.status === 400, String(r.status));
  before = mailsNow();
  r = await api("POST", "/api/collections/users/confirm-password-reset", { json: { token: resetToken, check: resetCheck, password: resetPw, passwordConfirm: resetPw } });
  check("Neues Passwort festlegen", r.status === 204, JSON.stringify(r.data));
  if (r.status === 204) { pw = resetPw; writeFileSync(pwFile, resetPw); }
  m = await newMail(before);
  check("  Hinweis-Mail: Passwort geändert", m?.to[0] === newEmail && m.subject.includes("Passwort geändert"), JSON.stringify(m));
  r = await api("POST", "/api/collections/users/confirm-password-reset", { json: { token: resetToken, check: resetCheck, password: resetPw, passwordConfirm: resetPw } });
  check("  Link nur einmal benutzbar", r.status === 400, String(r.status));
  check("  Anmeldung mit neuem Passwort", (auth = await login(pw)).status === 200, String(auth.status));
  r = await api("PATCH", `/api/collections/vaults/records/${vaultId}`, { token: auth.data.token, json: { ai_key: null } });
  check("  ohne Stempel trotzdem nichts änderbar", r.status === 403, String(r.status));
  console.log(`     Testkonto heißt jetzt ${newEmail}`);
}

// --- edges ---
r = await api("GET", "/api/collections/users%2Frecords", {});
check("%2F im Pfad: 400", r.status === 400, String(r.status));
const home = await fetch(BASE + "/");
await home.text();
check("X-XSS-Protection: 0", home.headers.get("x-xss-protection") === "0", String(home.headers.get("x-xss-protection")));
r = await api("POST", "/api/tresor/csp-report", { json: { "csp-report": { "violated-directive": "x\nCSP blocked: gefälscht", "blocked-uri": "y".repeat(500) } } });
check("CSP-Meldung angenommen", r.status === 204, String(r.status));
let braked = 0;
for (let i = 0; i < 25; i++) {
  r = await api("POST", "/api/tresor/csp-report", { json: { "csp-report": { "violated-directive": "test" } } });
  if (r.status === 429) braked++;
}
check("CSP-Meldestelle gebremst (20 pro Minute)", braked > 0, `${braked} von 25 gebremst`);

console.log(`\n${ok} OK, ${fail} FEHLER`);
process.exit(fail ? 1 : 0);
