/// <reference path="../../pb_data/types.d.ts" />

const { canonical } = require(`${__hooks}/lib/mail-settings.js`);
const ADDRESS = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;
const RECIPIENTS = "deadline_reminder_recipients";
const DAYS = "deadline_reminder_days";
const PAUSED = "deadline_reminders_paused";

function changedSince(before, current) {
  return [RECIPIENTS, DAYS, PAUSED]
    .some((field) => toString(before.get(field)) !== toString(current.get(field)));
}

function normalizeAddresses(values) {
  if (!Array.isArray(values)) throw new BadRequestError("Eine Liste mit Empfängeradressen wird benötigt.");

  const seen = new Set();
  const addresses = [];
  for (const value of values) {
    const address = typeof value === "string" ? value.trim() : "";
    if (address.length > 254 || !ADDRESS.test(address)) throw new BadRequestError("Bitte eine gültige Empfängeradresse eintragen.");
    const key = canonical(address);
    if (seen.has(key)) throw new BadRequestError("Diese Empfängeradresse ist bereits eingetragen.");
    seen.add(key);
    addresses.push(address);
  }
  return addresses;
}

function apply(e, stamp, keys, before) {
  const listChanged = keys.includes(RECIPIENTS);
  const daysChanged = keys.includes(DAYS);
  const pausedChanged = keys.includes(PAUSED);
  if (!listChanged && !daysChanged && !pausedChanged) return;
  if (stamp.header(e, stamp.VERSION_HEADER) !== before.getString("updated")) {
    throw new ApiError(409, "Die Fristerinnerungen wurden inzwischen geändert. Bitte öffne die Einstellungen erneut.");
  }
  const values = JSON.parse(toString(e.record.get(RECIPIENTS)) || "null");
  // Never saved list = no recipients (no fallback to any other address).
  const addresses = values === null && !listChanged ? [] : normalizeAddresses(values);
  const days = JSON.parse(toString(e.record.get(DAYS)) || "null");
  if (daysChanged && (!Array.isArray(days) || days.length > 5 ||
    days.some((day) => !Number.isSafeInteger(day) || day < 0) || new Set(days).size !== days.length)) {
    throw new BadRequestError("Bitte höchstens fünf verschiedene Zeitpunkte in ganzen Tagen eintragen.");
  }
  if (pausedChanged && !e.record.getBool(PAUSED)) {
    if (!addresses.length) throw new BadRequestError("Bitte eine Empfängeradresse für Fristerinnerungen eintragen.");
    if (days?.length === 0) throw new BadRequestError("Bitte einen Zeitpunkt für Fristerinnerungen hinzufügen.");
  }
  if (!addresses.length || days?.length === 0) {
    e.record.set(PAUSED, true);
  }
  if (listChanged) e.record.set(RECIPIENTS, addresses);
  if (daysChanged) e.record.set(DAYS, days);
}

module.exports = { apply, changedSince };
