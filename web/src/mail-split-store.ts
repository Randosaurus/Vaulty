// Where the SPLIT Stichwort is kept: in the vault, locked with the Schlüssel (only the device needs it, because
// only the device imports mail). Not set yet = DEFAULT_SPLIT_WORD; "" = the owner switched SPLIT off.
import { currentUserId, saveMailSplit, type VaultRecord } from "./api";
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
