/// <reference path="../pb_data/types.d.ts" />

// Every change needs the Stempel (proof of the Schlüssel), see lib/stempel.js.
// With the password alone one can only look at locked data. Superusers (admin via SSH tunnel)
// are not checked.

// ---------- Briefe ----------

onRecordCreateRequest((e) => {
  const s = require(`${__hooks}/lib/stempel.js`);
  s.requireStamp(e);
  s.onlyKeys(e, ["id", "owner", "title", "deadline", "key_wrap", "meta", "pages", "ai_status", "confidential"]);
  if (!s.isWrap(e.record.get("key_wrap")) || !s.isWrap(e.record.get("meta"))) throw new BadRequestError("Brief ist nicht verschlossen.");
  s.checkNewPages(e.record);
  if (!e.record.get("title")) e.record.set("title", "Neuer Brief");
  // A new letter is unread, or (Schwärzen, NEXTSTEPS 1) waits from its first moment until the owner has marked
  // what to black out: set afterwards, another device could read it unmarked in between.
  const status = e.record.getString("ai_status");
  if (status && status !== "pending" && status !== "waiting") throw new BadRequestError("Ein neuer Brief ist ungelesen.");
  // A letter marked "streng vertraulich" always starts waiting.
  e.record.set("ai_status", status === "waiting" || e.record.getBool("confidential") ? "waiting" : "pending");
  e.record.set("ai_error", "");
  e.record.set("trashed", "");
  e.next();
}, "documents");

onRecordUpdateRequest((e) => {
  const s = require(`${__hooks}/lib/stempel.js`);
  s.requireStamp(e);
  if (e.hasSuperuserAuth()) return e.next();
  // Pages are only ever added at the end; the letter's key never changes.
  // ("pages+", "+pages", "pages-" all arrive as "pages"; the list check below allows only appending)
  s.onlyKeys(e, ["title", "deadline", "meta", "ai_status", "ai_error", "trashed", "pages", "confidential"]);
  const before = e.record.original();

  if (toString(e.record.get("key_wrap")) !== toString(before.get("key_wrap"))) throw new BadRequestError("Der Briefschlüssel lässt sich nicht ändern.");
  // New list: kept file names (strings) followed by newly uploaded files (objects).
  const old = before.getStringSlice("pages");
  const raw = e.record.get("pages") || [];
  const now = [];
  for (let i = 0; i < raw.length; i++) now.push(raw[i]);
  const kept = now.filter((x) => typeof x === "string");
  if (kept.length !== old.length || old.some((name, i) => now[i] !== name)) throw new BadRequestError("Seiten lassen sich nur anhängen.");
  s.checkNewPages(e.record);
  if (!s.isWrap(e.record.get("meta"))) throw new BadRequestError("Angaben sind nicht verschlossen.");
  if (s.AI_ERRORS.indexOf(e.record.getString("ai_error")) < 0) throw new BadRequestError("Unbekannter Fehlercode.");
  // "Streng vertraulich" (Schwärzen): a letter that just got this mark or new pages has parts without black boxes
  // yet, so it waits again, whatever the device asked for (also an old app version that knows nothing of it).
  if (e.record.getBool("confidential") && (!before.getBool("confidential") || now.length > old.length)) {
    e.record.set("ai_status", "waiting");
    e.record.set("ai_error", "");
  }
  // A waiting letter is released only as unread ("Fertig"): never straight to being read, nor marked as read by an
  // edit, so no device reads it before the owner has marked everything.
  const status = e.record.getString("ai_status");
  if (before.getString("ai_status") === "waiting" && status !== "waiting" && status !== "pending") {
    throw new BadRequestError("Dieser Brief wartet aufs Schwärzen.");
  }
  s.writeIfUnchanged(e, "documents", before, "Dieser Brief wurde inzwischen woanders geändert.");
}, "documents");

// Endgültig löschen (only from the Papierkorb, see the API rule): also only from the current state.
onRecordDeleteRequest((e) => {
  const s = require(`${__hooks}/lib/stempel.js`);
  s.requireStamp(e);
  if (e.hasSuperuserAuth()) return e.next();
  s.writeIfUnchanged(e, "documents", e.record, "Dieser Brief wurde inzwischen woanders geändert.");
}, "documents");

// ---------- Tresor-Eintrag ----------

// Setup: the first, still unconfirmed vault may be written without Stempel (there is none yet).
onRecordCreateRequest((e) => {
  const s = require(`${__hooks}/lib/stempel.js`);
  if (e.hasSuperuserAuth()) return e.next();
  s.onlyKeys(e, ["owner", "emergency", "confirmed", "proof_hash"]);
  if (e.record.getBool("confirmed")) throw new BadRequestError("Erst die Probe, dann bestätigen.");
  if (!e.record.getString("proof_hash")) throw new BadRequestError("Stempel fehlt.");
  e.next();
}, "vaults");

onRecordUpdateRequest((e) => {
  const s = require(`${__hooks}/lib/stempel.js`);
  if (e.hasSuperuserAuth()) return e.next();
  const before = e.record.original();
  const keys = s.bodyKeys(e);
  const mail = require(`${__hooks}/lib/mail-settings.js`);
  const deadlines = require(`${__hooks}/lib/deadline-settings.js`);
  const app = e.app;
  app.runInTransaction((tx) => {
    // Check against the stored state and write in one step: a request prepared on an older state
    // (another device, or a second request during the setup) must never overwrite a newer one.
    const current = tx.findRecordById("vaults", e.record.id);
    if (current.getString("updated") !== before.getString("updated")) {
      throw new ApiError(409, "Die Tresor-Einstellungen wurden inzwischen geändert. Bitte öffne sie erneut.");
    }
    if (!current.getBool("confirmed")) {
      // Setup: replace the attempt, or confirm after the probe (confirming needs the Stempel).
      s.onlyKeys(e, ["emergency", "confirmed", "proof_hash"]);
      if (e.record.getBool("confirmed") && !s.stampMatches(e, e.record)) throw new ForbiddenError("Stempel passt nicht.");
    } else {
      s.requireStamp(e);
      // emergency = Notfallcode tauschen (the app has checked the new code with a probe first)
      s.onlyKeys(e, ["ai_key", "ai_notes", "backup_recipient", "emergency", "deadline_reminders_paused", "deadline_reminder_recipients", "deadline_reminder_days", "mail_recipient", "mail_sender", "mail_senders", "mail_split", "mail_secret", "own_folders"]);
      // The device must have changed what it last loaded (e.g. the list of own folders).
      if (s.header(e, s.VERSION_HEADER) !== current.getString("updated")) {
        throw new ApiError(409, "Die Tresor-Einstellungen wurden inzwischen geändert. Bitte öffne sie erneut.");
      }
      deadlines.apply(e, s, keys, current);
      mail.apply(e, s, keys, current);
      const aiKey = e.record.get("ai_key");
      if (toString(aiKey) !== "" && toString(aiKey) !== "null" && !s.isWrap(aiKey)) throw new BadRequestError("KI-Key ist nicht verschlossen.");
      const aiNotes = e.record.get("ai_notes");
      if (toString(aiNotes) !== "" && toString(aiNotes) !== "null" && !s.isWrap(aiNotes)) throw new BadRequestError("Anweisungen für die KI sind nicht verschlossen.");
      const mailSplit = e.record.get("mail_split");
      if (toString(mailSplit) !== "" && toString(mailSplit) !== "null" && !s.isWrap(mailSplit)) throw new BadRequestError("Stichwort für den Mail-Import ist nicht verschlossen.");
      const mailSecret = e.record.get("mail_secret");
      if (toString(mailSecret) !== "" && toString(mailSecret) !== "null" && !s.isWrap(mailSecret)) throw new BadRequestError("Stichwort für den Mail-Import ist nicht verschlossen.");
      const ownFolders = e.record.get("own_folders");
      if (toString(ownFolders) !== "" && toString(ownFolders) !== "null" && !s.isWrap(ownFolders)) throw new BadRequestError("Eigene Ordner sind nicht verschlossen.");
      if (!s.isCodeWrap(e.record.get("emergency"))) throw new BadRequestError("Notfall-Kopie hat ein falsches Format.");
      // Backup key: empty (backup off) or one public age key, nothing else (Prüfrunde 2, A14)
      const recipient = e.record.getString("backup_recipient");
      if (recipient !== "" && !/^age1[02-9ac-hj-np-z]{58}$/.test(recipient)) throw new BadRequestError("Backup-Schlüssel hat ein falsches Format.");
    }
    e.app = tx;
    try {
      e.next();
    } finally {
      e.app = app;
    }
  });
}, "vaults");

// Reading the vault: who has only the password does not see the allowed mail senders and the deadline
// recipients (Prüfrunde 3, C2). The app sends the Stempel with every request once Vaulty is open.
onRecordEnrich((e) => {
  const s = require(`${__hooks}/lib/stempel.js`);
  const info = e.requestInfo;
  const superuser = info && info.auth && info.auth.collection().name === "_superusers";
  if (info && !superuser && !s.stampInInfo(info, e.record)) {
    e.record.hide("mail_senders", "mail_sender", "deadline_reminder_recipients");
  }
  e.next();
}, "vaults");

// Hidden in the answer is not enough: a filter or sort on these fields would still tell yes or no, letter by
// letter (Prüfrunde 4). The app never searches by them, so no list or record request may name them.
// (Live updates carry no filters: only the "vaulty-mail" topic can be subscribed, see mail.pb.js.)
routerUse((e) => {
  const path = e.request.url.path || "";
  if (path.indexOf("/api/collections/") === 0) {
    const q = e.request.url.query();
    const asked = String(q.get("filter") || "") + " " + String(q.get("sort") || "");
    if (/mail_sender|reminder_recipients/i.test(asked) && !e.hasSuperuserAuth()) throw new BadRequestError("Nach diesen Feldern kann nicht gesucht werden.");
  }
  return e.next();
});

// ---------- Geräte ----------

onRecordCreateRequest((e) => {
  const s = require(`${__hooks}/lib/stempel.js`);
  s.requireStamp(e);
  if (e.hasSuperuserAuth()) return e.next();
  s.onlyKeys(e, ["owner", "name", "credential_id", "prf_salt", "wrap"]);
  if (!s.isWrap(e.record.get("wrap"))) throw new BadRequestError("Geräte-Kopie ist nicht verschlossen.");
  // Count and create in one transaction: two requests at once cannot both pass the limit (Prüfrunde 3, A14).
  const app = e.app;
  app.runInTransaction((tx) => {
    if (tx.countRecords("devices", $dbx.hashExp({ owner: e.auth.id })) >= s.MAX_DEVICES) throw new BadRequestError("Es sind schon " + s.MAX_DEVICES + " Geräte freigeschaltet.");
    e.app = tx;
    try {
      e.next();
    } finally {
      e.app = app;
    }
  });
}, "devices");

// Gerät entfernen
onRecordDeleteRequest((e) => {
  const s = require(`${__hooks}/lib/stempel.js`);
  s.requireStamp(e);
  e.next();
}, "devices");

// ---------- Konto (Passwort ändern) ----------

onRecordUpdateRequest((e) => {
  const s = require(`${__hooks}/lib/stempel.js`);
  s.requireStamp(e);
  if (e.hasSuperuserAuth()) return e.next();
  s.onlyKeys(e, ["oldPassword", "password", "passwordConfirm"]);
  if (String(e.requestInfo().body.password || "").length < 10) throw new BadRequestError("Das Passwort braucht mindestens 10 Zeichen.");
  e.next();
  // A notice to the login address (Prüfrunde 5, Fund 6, lib/konto-check.js).
  require(`${__hooks}/lib/konto-check.js`).notify(e.app, e.record.email(), { kind: "password" });
}, "users");
