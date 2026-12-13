// Notfallmappe entries (since 08.12.2026): the owner keeps the list of contracts, insurances and banks
// by hand; the app only suggests entries from letters. The server checks the entries and writes the
// readable list (`liste`) from them, which server/tresor-totmann appends to the mail. So the mail always
// shows exactly the entries the owner sees. Used by lib/notfall.js and pb_migrations/1764603000_notfall_eintraege.js.

const policy = require("./notfall-bank-details.json");
const BANK_LABEL = new RegExp(policy.label, "i");
const IBAN = new RegExp(policy.iban, "i");

const MAX_ENTRIES = 200;
const MAX_NUMBERS = 6;
const MAX_LIST = 30000;
const SECTIONS = [["contracts", "Verträge"], ["insurance", "Versicherungen"], ["bank", "Banken"]];
// Fixed labels only (same as web/src/notfall.ts NUMBER_KINDS): nothing written next to a number slips in.
const KINDS = ["Vertragsnr.", "Kundennr.", "Versicherungsnr.", "Versichertennr.", "Mitgliedsnr.", "Vertragskonto", "Zählernr.", "Rufnr.", "Anschlussnr."];
const ID = /^[a-z0-9]{8,24}$/;
const CTRL = /[\x00-\x1f\x7f]/;
// Same invisible characters as lib/notfall.js: they would break or turn lines in the mail.
const INVISIBLE = /[\u0080-\u009f ­​-‏‪-‮⁠-⁩﻿]/g;

function containsBankDetails(value) {
  return BANK_LABEL.test(value) || IBAN.test(value);
}

function fail(message) {
  throw new BadRequestError(message);
}

function line(value, what, max, required) {
  if (typeof value !== "string") fail(what + " fehlt.");
  const v = value.replace(INVISIBLE, " ").replace(/\s+/g, " ").trim();
  if (CTRL.test(value.replace(/[\r\n\t]/g, " "))) fail(what + " enthält unerlaubte Zeichen.");
  if (required && !v) fail(what + " fehlt.");
  if (v.length > max) fail(what + " ist zu lang (höchstens " + max + " Zeichen).");
  if (containsBankDetails(v)) fail("Bankverbindungen (IBAN, Kontonummer) gehören nicht in die Notfallmappe.");
  return v;
}

/** Checks what the app sends and returns the clean entries (throws BadRequestError). */
function check(value) {
  if (!Array.isArray(value)) fail("Einträge fehlen.");
  if (value.length > MAX_ENTRIES) fail("Höchstens " + MAX_ENTRIES + " Einträge.");
  const ids = {};
  return value.map((raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("Eintrag unlesbar.");
    for (const k of Object.keys(raw)) {
      if (["id", "bereich", "name", "nummern", "notiz"].indexOf(k) < 0) fail("Eintrag hat ein unbekanntes Feld: " + k);
    }
    if (typeof raw.id !== "string" || !ID.test(raw.id) || ids[raw.id]) fail("Eintrag hat keine gültige Kennung.");
    ids[raw.id] = true;
    if (!SECTIONS.some((s) => s[0] === raw.bereich)) fail("Eintrag hat keinen gültigen Bereich.");
    const name = line(raw.name, "Name des Eintrags", 80, true);
    const notiz = line(raw.notiz === undefined ? "" : raw.notiz, "Notiz", 200, false);
    if (!Array.isArray(raw.nummern)) fail("Nummern fehlen.");
    if (raw.nummern.length > MAX_NUMBERS) fail("Höchstens " + MAX_NUMBERS + " Nummern je Eintrag.");
    const nummern = [];
    for (const n of raw.nummern) {
      if (!n || typeof n !== "object" || Array.isArray(n) || Object.keys(n).sort().join(",") !== "art,wert") fail("Nummer unlesbar.");
      if (KINDS.indexOf(n.art) < 0) fail("Unbekannte Art der Nummer.");
      const wert = line(n.wert, n.art, 40, false);
      if (wert) nummern.push({ art: n.art, wert: wert });
    }
    return { id: raw.id, bereich: raw.bereich, name: name, nummern: nummern, notiz: notiz };
  });
}

/** The readable list for the mail, in the order the app keeps (sorted by name within each area). */
function render(entries) {
  const out = [];
  for (const [key, heading] of SECTIONS) {
    const blocks = entries.filter((e) => e.bereich === key).map((e) => {
      const lines = ["- " + e.name];
      if (e.nummern.length) lines.push("  " + e.nummern.map((n) => n.art + " " + n.wert).join(" · "));
      if (e.notiz) lines.push("  " + e.notiz);
      return lines.join("\n");
    });
    if (blocks.length) out.push(heading, blocks.join("\n\n"), "");
  }
  const text = out.join("\n").trim();
  if (text.length > MAX_LIST) fail("Die Liste wäre zu lang (höchstens " + MAX_LIST + " Zeichen).");
  return text;
}

/** Map an old list label ("Kundennr.", "Versicherungsnr.") to a fixed kind; unknown ones count as Vertragsnr. */
function kindOf(label) {
  return KINDS.indexOf(label) >= 0 ? label : "Vertragsnr.";
}

/**
 * Turns an automatic list from before 08.12.2026 into entries (migration). Format:
 * section heading, "- Name · Titel" or "- Name", then an indented line "Label Wert · Label Wert".
 * The title becomes the note; nothing is dropped, masked numbers included.
 */
function parseOldList(text, newId) {
  const entries = [];
  let bereich = "";
  let current = null;
  for (const raw of String(text || "").split("\n")) {
    const section = SECTIONS.find((s) => s[1] === raw.trim());
    if (section) {
      bereich = section[0];
      current = null;
    } else if (raw.startsWith("- ") && bereich) {
      const parts = raw.slice(2).split(" · ");
      const name = parts[0].trim().slice(0, 80) || "Ohne Absender";
      current = { id: newId(), bereich: bereich, name: name, nummern: [], notiz: parts.slice(1).join(" · ").trim().slice(0, 200) };
      entries.push(current);
    } else if (raw.startsWith("  ") && current) {
      for (const fact of raw.trim().split(" · ")) {
        if (current.nummern.length >= MAX_NUMBERS) break;
        // Values may hold spaces ("12 345"): take the label from the known kinds, not from the last space.
        const known = KINDS.find((k) => fact.startsWith(k + " "));
        const space = known ? known.length : fact.indexOf(" ");
        if (space < 1) continue;
        const wert = fact.slice(space + 1).replace(/\s+/g, " ").trim().slice(0, 40);
        if (wert && !containsBankDetails(wert)) current.nummern.push({ art: kindOf(fact.slice(0, space).trim()), wert: wert });
      }
    }
  }
  return entries.slice(0, MAX_ENTRIES);
}

module.exports = { check, render, parseOldList, KINDS };
