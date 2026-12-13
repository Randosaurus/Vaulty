// Shortens a PDF for the AI in its own thread (ai.ts): a PDF that keeps the PDF library busy
// for too long is stopped from outside (worker.terminate) instead of freezing the tab (Prüfrunde 2, C9).
// Pages the owner hid (0-based in `skip`) are cut out as well.
import { firstPdfPages } from "./ai-limits";

self.onmessage = async (event: MessageEvent<{ bytes: Uint8Array<ArrayBuffer>; skip: number[] }>) => {
  const short = await firstPdfPages(event.data.bytes, event.data.skip);
  if (short) self.postMessage(short, { transfer: short.total ? [short.bytes.buffer] : [] });
  else self.postMessage(null);
};
