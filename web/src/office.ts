// Word, Excel and text attachments are read in the office worker (office-worker.ts), never on the page itself.
// A worker that takes longer than OFFICE_TIME_LIMIT is stopped: the page stays usable and the attachment counts
// as unreadable (Prüfrunde 5: a small crafted file froze or crashed the tab on every opening).
import type { OfficeAnswer, OfficePreview, OfficeRequest } from "./office-worker";

export const OFFICE_TIME_LIMIT = 20_000;
export const TOO_SLOW = "Die Datei ließ sich nicht rechtzeitig lesen.";

function inWorker(request: OfficeRequest): Promise<OfficeAnswer & { ok: true }> {
  const worker = new Worker(new URL("./office-worker.ts", import.meta.url), { type: "module" });
  return new Promise<OfficeAnswer & { ok: true }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(TOO_SLOW)), OFFICE_TIME_LIMIT);
    worker.onmessage = (event: MessageEvent<OfficeAnswer>) => {
      clearTimeout(timer);
      if (event.data.ok) resolve(event.data);
      else reject(new Error(event.data.error));
    };
    // The worker itself failed (also when it ran out of memory): the file counts as unreadable.
    worker.onerror = () => { clearTimeout(timer); reject(new Error("Die Datei lässt sich nicht lesen.")); };
    // A copy: the caller keeps its bytes.
    worker.postMessage(request);
  }).finally(() => worker.terminate());
}

/** Plain text of a text attachment for the AI (at most `max` characters). Throws if it cannot be read in time. */
export async function officeText(filename: string, bytes: Uint8Array<ArrayBuffer>, max: number): Promise<string> {
  return (await inWorker({ op: "text", filename, bytes, max })).text ?? "";
}

/** What the preview of a Word, Excel or Markdown attachment shows. Throws if it cannot be read in time. */
export async function officePreview(filename: string, bytes: Uint8Array<ArrayBuffer>): Promise<OfficePreview> {
  const preview = (await inWorker({ op: "preview", filename, bytes })).preview;
  if (!preview) throw new Error("Die Datei lässt sich nicht lesen.");
  return preview;
}
