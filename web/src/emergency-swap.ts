// Swapping the Notfall-Kopie for a new Notfallcode (Prüfrunde 3, A1), apart from the screen so it can be tested.
// - works on its own copy of the Schlüssel: wiping the caller's buffer meanwhile (Abbrechen, closing) changes nothing
// - the new copy is opened with the new code on this device and checked against the Stempel before it is sent
// - only replaces the copy the key was opened from; a change on another device in between is reported, not overwritten
// - if the answer to the save is lost (network), the server is asked which copy it holds now

import { deriveStamp, lockWithCode, openWithCode, sameWrap, type Wrap } from "./vault.ts";

export type SwapResult =
  | { state: "neu" } // the new code is valid now
  | { state: "alt"; error: unknown } // nothing changed, the old code is still valid
  | { state: "woanders" } // the Notfall-Kopie was replaced elsewhere in the meantime
  | { state: "unklar"; error: unknown }; // could not find out (no connection): try again

export class EmergencySwap<V extends { emergency: Wrap }> {
  /** The copy sent last; if the server holds it, an earlier try did get through. */
  private sent: Wrap | null = null;

  private readonly before: Wrap;
  private readonly load: () => Promise<V | null>;
  private readonly save: (vault: V, wrap: Wrap) => Promise<void>;

  constructor(before: Wrap, load: () => Promise<V | null>, save: (vault: V, wrap: Wrap) => Promise<void>) {
    this.before = before;
    this.load = load;
    this.save = save;
  }

  /** True once a copy was sent whose outcome is not known for sure. */
  get pending(): boolean {
    return this.sent !== null;
  }

  async run(key: Uint8Array<ArrayBuffer>, code: string, userId: string, stamp: string): Promise<SwapResult> {
    const own = key.slice();
    try {
      let vault: V | null;
      try {
        vault = await this.load();
      } catch (err) {
        return this.sent ? { state: "unklar", error: err } : { state: "alt", error: err };
      }
      if (!vault) return { state: "alt", error: new Error("Tresor nicht geladen.") };
      if (this.sent && sameWrap(vault.emergency, this.sent)) return this.done();
      if (!sameWrap(vault.emergency, this.before)) return { state: "woanders" };
      this.sent = null; // the server still holds the old copy: an earlier try did not get through

      if (!stamp || (await deriveStamp(own)) !== stamp) return { state: "alt", error: new Error("Vaulty wurde inzwischen geschlossen.") };
      const wrap = await lockWithCode(own, code, userId);
      const check = await openWithCode(wrap, code, userId);
      const fits = (await deriveStamp(check)) === stamp;
      check.fill(0);
      if (!fits) return { state: "alt", error: new Error("Die neue Kopie passt nicht. Bitte nochmal versuchen.") };

      this.sent = wrap;
      try {
        await this.save(vault, wrap);
        return this.done();
      } catch (err) {
        return await this.settle(err);
      }
    } finally {
      own.fill(0);
    }
  }

  /** The save failed or its answer got lost: look which copy the server holds now. */
  private async settle(error: unknown): Promise<SwapResult> {
    let now: V | null;
    try {
      now = await this.load();
    } catch {
      return { state: "unklar", error };
    }
    if (now && this.sent && sameWrap(now.emergency, this.sent)) return this.done();
    if (now && sameWrap(now.emergency, this.before)) {
      this.sent = null;
      return { state: "alt", error };
    }
    return now ? { state: "woanders" } : { state: "unklar", error };
  }

  private done(): SwapResult {
    this.sent = null;
    return { state: "neu" };
  }
}
