import { connectMailEvents, subscribeToMailEvents } from "./api";
import { importMail } from "./mail-import";
import * as session from "./session";

type ImportResult = Awaited<ReturnType<typeof importMail>>;

/** Follow the authenticated PocketBase event stream. No mail content arrives on it. */
async function receive(signal: AbortSignal, checkInbox: () => void): Promise<void> {
  const reader = (await connectMailEvents(signal)).getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let event = "";
  let clientId = "";
  let subscribed = false;
  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      let end: number;
      while ((end = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, end).replace(/\r$/, "");
        buffer = buffer.slice(end + 1);
        if (line.startsWith("id:")) clientId = line.slice(3).trim();
        if (line.startsWith("event:")) event = line.slice(6).trim();
        if (line) continue;
        if (event === "PB_CONNECT" && clientId && !subscribed) {
          await subscribeToMailEvents(clientId, signal);
          subscribed = true;
          checkInbox(); // Covers anything stored just before subscription or while offline.
        } else if (event === "vaulty-mail" && subscribed) {
          checkInbox();
        }
        event = "";
      }
      if (buffer.length > 4096) throw new Error("Ungültige Mail-Benachrichtigung.");
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

let stopWatching: (() => void) | undefined;
session.onLock(() => stopWatching?.());

export function watchMail(onImport: (result: ImportResult) => void, refresh: () => void): void {
  stopWatching?.();
  const key = session.getDataKey();
  let connection: AbortController | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let inProgress = false;
  let requested = false;
  const visible = () => !stopped && document.visibilityState === "visible" &&
    session.isUnlocked() && session.getDataKey() === key;

  const checkInbox = async () => {
    requested = true;
    if (inProgress) return;
    inProgress = true;
    try {
      while (requested && visible()) {
        requested = false;
        const result = await importMail(refresh);
        if (visible()) onImport(result);
      }
    } catch { /* The next connection or mail signal tries again. */ }
    finally { inProgress = false; }
  };

  const connect = (wait = 1000) => {
    if (!visible() || connection) return;
    const active = new AbortController();
    connection = active;
    let healthy = false;
    void receive(active.signal, () => {
      healthy = true;
      void checkInbox();
    }).catch(() => {}).finally(() => {
      if (connection !== active) return;
      connection = undefined;
      if (visible()) retry = setTimeout(() => connect(healthy ? 1000 : Math.min(wait * 2, 30000)), healthy ? 1000 : wait);
    });
  };

  const disconnect = () => {
    clearTimeout(retry);
    connection?.abort();
    connection = undefined;
  };
  const update = () => { if (visible()) connect(); else disconnect(); };
  document.addEventListener("visibilitychange", update);
  window.addEventListener("online", update);
  stopWatching = () => {
    stopped = true;
    disconnect();
    document.removeEventListener("visibilitychange", update);
    window.removeEventListener("online", update);
    stopWatching = undefined;
  };
  update();
}
