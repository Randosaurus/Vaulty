// Where the SPLIT Stichwort is kept: in the vault, locked with the Schlüssel (only the device needs it, because
// only the device imports mail). Not set yet = DEFAULT_SPLIT_WORD; "" = the owner switched SPLIT off.
import { currentUserId, saveMailSecret, saveMailSplit, type VaultRecord } from "./api";
import { lockSecret, openSecret } from "./vault";
import { DEFAULT_SPLIT_WORD } from "./mail-split";
import * as session from "./session";

const PURPOSE = "mail-split";

/** Throws when a stored word cannot be opened. */
export async function openSplitWord(vault: VaultRecord | null): Promise<string> {
  if (!vault?.mail_split) return DEFAULT_SPLIT_WORD;
  return openSecret(vault.mail_split, session.getDataKey(), currentUserId(), PURPOSE);
}

/** Saves the word on `vault` (as loaded) and returns the vault as it is now. */
export async function storeSplitWord(vault: VaultRecord, word: string): Promise<VaultRecord> {
  return saveMailSplit(vault, await lockSecret(word, session.getDataKey(), currentUserId(), PURPOSE));
}

// The Stichwort for confidential mails (Schwärzen, Schritt 5): kept the same way; not set = off.
const SECRET_PURPOSE = "mail-secret";

/** Throws when a stored word cannot be opened. */
export async function openSecretWord(vault: VaultRecord | null): Promise<string> {
  if (!vault?.mail_secret) return "";
  return openSecret(vault.mail_secret, session.getDataKey(), currentUserId(), SECRET_PURPOSE);
}

export async function storeSecretWord(vault: VaultRecord, word: string): Promise<VaultRecord> {
  return saveMailSecret(vault, await lockSecret(word, session.getDataKey(), currentUserId(), SECRET_PURPOSE));
}
