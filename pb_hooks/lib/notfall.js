/// <reference path="../../pb_data/types.d.ts" />

// Notfall-Mappe: reading and checking what the app sends (used by pb_hooks/notfall.pb.js).
// The collection has no API rules at all; only these routes (with the Stempel) touch it.

const MAX_PERSONEN = 5;
const TEST_HOURS = 24; // test mode switches itself off after this, so the real switch is never left disabled
// The list (`liste`) is no longer sent: the server writes it from `eintraege` (lib/notfall-entries.js).
// `ausgeblendet` = suggestions the owner hid, locked with the Schlüssel (the server cannot read them).
const KEYS = ["aktiv", "name", "personen", "anweisungen", "mail_subject", "mail_text", "eintraege", "ausgeblendet", "testmodus", "test_mail"];
// Same address check as the deadline reminders (Prüfrunde 2, A14): no spaces or line breaks, but the
// local part may hold every RFC character, ' ` $ | & { } and a leading - included. Scripts must always
// quote addresses and call msmtp with "--" (Prüfrunde 3, A14).
const MAIL =/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;
const CTRL_LINE = /[\x00-\x1f\x7f]/; // one-line fields: no control characters at all
// Invisible characters that break or turn lines in the recipient's mail program (C1 controls such as
// U+0085, U+2028/2029, direction marks): taken out of one-line fields (Prüfrunde 3, A14).
const INVISIBLE = /[\u0080-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
const CTRL_TEXT = /[\x00-\x08\x0b-\x1f\x7f]/; // texts: line breaks and tabs are fine
const entries = require("./notfall-entries.js");
const { isWrap } = require("./stempel.js");
const MAX_HIDDEN = 65536;

function now() {
  return new Date().toISOString().replace("T", " ");
}

/** The owner's Mappe, null only when there is none. A read error is thrown, never taken for "none" (Prüfrunde 3, A12). */
function find(ownerId, app = $app) {
  try {
    return app.findFirstRecordByFilter("notfall", "owner = {:o}", { o: ownerId });
  } catch (err) {
    if (String(err).indexOf("no rows in result set") >= 0) return null;
    throw err;
  }
}

function jsonOf(record, field, fallback) {
  try {
    const v = JSON.parse(toString(record.get(field)));
    return v === null || v === undefined ? fallback : v;
  } catch (err) {
    return fallback;
  }
}

function personenOf(record) {
  try {
    const p = JSON.parse(toString(record.get("personen")));
    return Array.isArray(p) ? p : [];
  } catch (err) {
    return [];
  }
}

function testActive(record) {
  const bis = record.getString("test_bis");
  return record.getBool("testmodus") && bis !== "" && bis > now();
}

/** What the app sees. */
function toJson(record) {
  if (!record) return { exists: false, stand: 0, aktiv: false, name: "", personen: [], anweisungen: "", mail_subject: "", mail_text: null, liste: "", eintraege: [], ausgeblendet: null, testmodus: false, test_mail: "", test_bis: "", zuletzt_da: "" };
  return {
    exists: true,
    stand: record.getInt("stand"),
    aktiv: record.getBool("aktiv"),
    name: record.getString("name"),
    personen: personenOf(record),
    anweisungen: record.getString("anweisungen"),
    mail_subject: record.getString("mail_subject"),
    mail_text: record.getBool("mail_text_custom") ? record.getString("mail_text") : null,
    liste: record.getString("liste"),
    eintraege: Array.isArray(jsonOf(record, "eintraege", [])) ? jsonOf(record, "eintraege", []) : [],
    ausgeblendet: jsonOf(record, "ausgeblendet", null),
    testmodus: testActive(record),
    test_mail: record.getString("test_mail"),
    test_bis: testActive(record) ? record.getString("test_bis") : "",
    zuletzt_da: record.getString("zuletzt_da"),
  };
}

function line(value, what, max) {
  if (typeof value !== "string") throw new BadRequestError(what + " fehlt.");
  const v = value.replace(INVISIBLE, "").trim();
  if (v.length > max) throw new BadRequestError(what + " ist zu lang (höchstens " + max + " Zeichen).");
  if (CTRL_LINE.test(v)) throw new BadRequestError(what + " enthält unerlaubte Zeichen.");
  return v;
}

function text(value, what, max) {
  if (typeof value !== "string") throw new BadRequestError(what + " fehlt.");
  const v = value.replace(/\r\n?/g, "\n");
  if (v.length > max) throw new BadRequestError(what + " ist zu lang (höchstens " + max + " Zeichen).");
  if (CTRL_TEXT.test(v)) throw new BadRequestError(what + " enthält unerlaubte Zeichen.");
  return v;
}

function mail(value, what) {
  const v = line(value, what, 200);
  if (v !== "" && !MAIL.test(v)) throw new BadRequestError(what + " ist keine gültige Mail-Adresse.");
  return v;
}

/** Applies the changes of one save (only the given keys) and checks the result. */
function apply(record, rawBody) {
  // plain JS values (the request body arrives as Go values)
  const body = JSON.parse(JSON.stringify(rawBody || {}));
  // a test run that has ended no longer counts (its rules must not block anything later)
  if (record.getBool("testmodus") && !testActive(record)) {
    record.set("testmodus", false);
    record.set("test_bis", "");
  }
  for (const k of Object.keys(body)) {
    if (KEYS.indexOf(k) < 0 && k !== "personen_vorher" && k !== "stand") throw new BadRequestError("Feld darf hier nicht geändert werden: " + k);
  }
  // Prüfrunde 3, A4: every change of the owner's must be made on the stored state (counter `stand`).
  const own = Object.keys(body).some((k) => KEYS.indexOf(k) >= 0);
  if (own) {
    if (body.stand !== record.getInt("stand")) {
      throw new ApiError(409, "Die Notfallmappe wurde inzwischen woanders geändert. Bitte öffne die Seite neu.");
    }
    record.set("stand", record.getInt("stand") + 1);
  }
  if ("name" in body) record.set("name", line(body.name, "Dein Name", 80));
  if ("anweisungen" in body) record.set("anweisungen", text(body.anweisungen, "Anweisungen", 20000));
  if ("mail_subject" in body) record.set("mail_subject", line(body.mail_subject, "Betreff", 200));
  if ("mail_text" in body) {
    if (body.mail_text === null) {
      // "Vorschlag wiederherstellen": back to the standard text, which follows later improvements
      record.set("mail_text", "");
      record.set("mail_text_custom", false);
    } else {
      record.set("mail_text", text(body.mail_text, "Mailtext", 30000));
      record.set("mail_text_custom", true);
    }
  }
  if ("eintraege" in body) {
    const list = entries.check(body.eintraege);
    record.set("liste", entries.render(list));
    record.set("eintraege", list);
  }
  if ("ausgeblendet" in body) {
    const hidden = body.ausgeblendet;
    if (hidden !== null && !isWrap(JSON.stringify(hidden))) throw new BadRequestError("Ausgeblendete Vorschläge sind nicht verschlossen.");
    if (JSON.stringify(hidden).length > MAX_HIDDEN) throw new BadRequestError("Zu viele ausgeblendete Vorschläge.");
    record.set("ausgeblendet", hidden);
  }
  if ("test_mail" in body) record.set("test_mail", mail(body.test_mail, "Test-Adresse"));
  if ("personen" in body) {
    // The list this change was made on must still be the stored one: an old tab or another device
    // must not bring back a removed person or drop a newly added one.
    const stored = personenOf(record).map((p) => [p.name, p.mail]);
    const seen = Array.isArray(body.personen_vorher) ? body.personen_vorher.map((p) => [p && p.name, p && p.mail]) : null;
    if (!seen || JSON.stringify(seen) !== JSON.stringify(stored)) {
      throw new ApiError(409, "Die Vertrauenspersonen wurden inzwischen woanders geändert. Bitte öffne die Seite neu.");
    }
    if (!Array.isArray(body.personen)) throw new BadRequestError("Vertrauenspersonen fehlen.");
    if (body.personen.length > MAX_PERSONEN) throw new BadRequestError("Höchstens " + MAX_PERSONEN + " Vertrauenspersonen.");
    const list = [];
    for (const p of body.personen) {
      if (!p || typeof p !== "object" || Array.isArray(p)) throw new BadRequestError("Vertrauensperson unlesbar.");
      const name = line(p.name, "Name der Vertrauensperson", 80);
      const m = mail(p.mail, "Mail der Vertrauensperson");
      if (!name || !m) throw new BadRequestError("Jede Vertrauensperson braucht Name und Mail-Adresse.");
      if (list.some((x) => x.mail.toLowerCase() === m.toLowerCase())) throw new BadRequestError("Eine Mail-Adresse steht doppelt drin.");
      list.push({ name: name, mail: m });
    }
    record.set("personen", list);
  }
  if ("aktiv" in body) {
    if (typeof body.aktiv !== "boolean") throw new BadRequestError("aktiv muss ja oder nein sein.");
    record.set("aktiv", body.aktiv);
  }
  if ("testmodus" in body) {
    if (typeof body.testmodus !== "boolean") throw new BadRequestError("testmodus muss ja oder nein sein.");
    record.set("testmodus", body.testmodus);
    record.set("test_bis", body.testmodus ? new Date(Date.now() + TEST_HOURS * 3600 * 1000).toISOString().replace("T", " ") : "");
  }
  if (record.getBool("aktiv")) {
    if (!record.getString("name")) throw new BadRequestError("Solange der Totmannschalter an ist, braucht es deinen Namen.");
    if (!personenOf(record).length) throw new BadRequestError("Solange der Totmannschalter an ist, braucht es mindestens eine Vertrauensperson.");
  }
  if (record.getBool("testmodus")) {
    if (!record.getBool("aktiv")) throw new BadRequestError("Der Testmodus geht nur bei eingeschaltetem Totmannschalter.");
    if (!record.getString("test_mail")) throw new BadRequestError("Für den Testmodus fehlt die Test-Adresse.");
    const own = personenOf(record).map((p) => p.mail.toLowerCase());
    if (own.indexOf(record.getString("test_mail").toLowerCase()) >= 0) throw new BadRequestError("Die Test-Adresse darf keine Vertrauensperson sein.");
  }
  // every save with the Stempel is also a sign of life
  record.set("zuletzt_da", now());
}

module.exports = { find, toJson, apply, now };
