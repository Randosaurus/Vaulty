// Clean cached lists from older clients without opening the vault or sending a sign of life.
const policy = require("./notfall-bank-details.json");
const BANK_LABEL = new RegExp(policy.label, "i");
const IBAN = new RegExp(policy.iban, "i");
const CUSTOMER = /^kund(?:en)?[ .-]*(?:nummer|nr\b|id\b)/i;

function containsBankDetails(value) {
  return BANK_LABEL.test(value) || IBAN.test(value);
}

function keptFacts(text, separator, banks) {
  return text.split(separator).filter((part) => part.trim() &&
    !containsBankDetails(part) && (!banks || CUSTOMER.test(part.trim()))).join(separator);
}

function cleanList(list) {
  let banks = false;
  const lines = [];
  for (const line of list.split("\n")) {
    if (line === "Banken" || line === "Verträge" || line === "Versicherungen") {
      banks = line === "Banken";
      lines.push(line);
    } else if (line.startsWith("- ") && (banks || containsBankDetails(line))) {
      // Old lists put facts after a colon. Newer lists put them on an indented line.
      const body = line.slice(2);
      const colon = body.indexOf(": ");
      const separator = body.indexOf(" · ");
      const legacy = colon !== -1 && (separator === -1 || colon < separator);
      const entry = legacy ? body.slice(0, colon) : body;
      const [sender, ...titleParts] = entry.split(" · ");
      const title = titleParts.join(" · ");
      const name = containsBankDetails(sender) ? "Ohne Absender" : sender;
      const heading = !banks && title && !containsBankDetails(title) ? name + " · " + title : name;
      const facts = legacy ? keptFacts(body.slice(colon + 2), ", ", banks) : "";
      lines.push("- " + heading + (facts ? ": " + facts : ""));
    } else if (line.startsWith("  ") && (banks || containsBankDetails(line))) {
      const facts = keptFacts(line.trim(), " · ", banks);
      if (facts) lines.push("  " + facts);
    } else if (!containsBankDetails(line)) {
      lines.push(line);
    }
  }
  return lines.join("\n");
}

module.exports = { cleanList };
