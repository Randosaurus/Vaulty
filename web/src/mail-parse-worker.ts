// Takes an imported mail apart in its own thread (mail-import.ts): a mail that keeps the mail or HTML reader
// busy too long is stopped from outside (worker.terminate) and filed whole instead of freezing the page at
// every opening (Prüfrunde 5).
import { mailDetails, mailFiles, parseMail } from "./mail-view";
import { subjectHasWord, type SplitFile } from "./mail-split";

export type MailParseAnswer = { ok: true; details: ReturnType<typeof mailDetails>; files: SplitFile[] } | { ok: false };

self.onmessage = async (event: MessageEvent<{ bytes: Uint8Array; word: string }>) => {
  try {
    const mail = await parseMail(event.data.bytes);
    const details = mailDetails(mail);
    // The attachments only for SPLIT: the mail then becomes several letters.
    const files = subjectHasWord(mail.subject ?? "", event.data.word) ? mailFiles(mail) : [];
    self.postMessage({ ok: true, details, files } satisfies MailParseAnswer, { transfer: [...new Set(files.map((f) => f.bytes.buffer as ArrayBuffer))] });
  } catch {
    self.postMessage({ ok: false } satisfies MailParseAnswer);
  }
};
