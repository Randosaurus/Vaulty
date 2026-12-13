/// <reference path="../../pb_data/types.d.ts" />

const ADDRESS = /^[a-z0-9._+%-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

function canonical(address) {
  return address.toLowerCase().replace(/@googlemail\.com$/, "@gmail.com");
}

function readList(record) {
  const stored = toString(record.get("mail_senders"));
  const legacy = record.getString("mail_sender");
  if (!stored || stored === "null") return legacy ? [legacy] : [];
  return JSON.parse(stored);
}

function changedSince(before, current) {
  return ["mail_recipient", "mail_sender", "mail_senders"]
    .some((field) => toString(before.get(field)) !== toString(current.get(field)));
}

function apply(e, stamp, keys, before) {
  const recipient = e.record.getString("mail_recipient");
  if (recipient && !/^age1[02-9ac-hj-np-z]{58}$/.test(recipient)) throw new BadRequestError("Ungültiger Mail-Schlüssel.");

  const listChanged = keys.includes("mail_senders");
  const legacyChanged = keys.includes("mail_sender");
  if (!listChanged && !legacyChanged && !keys.includes("mail_recipient")) return;
  if (listChanged && legacyChanged) throw new BadRequestError("Bitte nur die Liste der Absenderadressen senden.");
  if (listChanged && stamp.header(e, stamp.VERSION_HEADER) !== before.getString("updated")) {
    throw new ApiError(409, "Die Mail-Import-Einstellungen wurden inzwischen geändert. Bitte öffne sie erneut.");
  }

  // Old clients can still change the first address or the switch without removing later addresses.
  const current = readList(before);
  let senders = listChanged ? JSON.parse(toString(e.record.get("mail_senders")) || "null") : current;
  if (legacyChanged) {
    const first = e.record.getString("mail_sender");
    const others = current.slice(1).filter((value) => canonical(value) !== canonical(first));
    senders = first ? [first, ...others] : others;
  }

  if (!Array.isArray(senders)) throw new BadRequestError("Eine Liste mit Absenderadressen wird benötigt.");
  const seen = new Set();
  const addresses = [];
  for (const sender of senders) {
    const address = typeof sender === "string" ? sender.trim() : "";
    if (address.length > 254 || !ADDRESS.test(address)) throw new BadRequestError("Bitte eine gültige Absenderadresse eintragen.");
    const key = canonical(address);
    if (seen.has(key)) throw new BadRequestError("Diese Absenderadresse ist bereits eingetragen.");
    seen.add(key);
    addresses.push(address);
  }
  if (recipient && !addresses.length) throw new BadRequestError("Bitte eine Absenderadresse für den Mail-Import eintragen.");
  e.record.set("mail_senders", addresses);
  e.record.set("mail_sender", addresses[0] || "");
}

module.exports = { apply, changedSince, canonical };
