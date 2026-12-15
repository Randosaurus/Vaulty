// Takes an imported mail apart in its own thread (mail-import.ts): a mail that keeps the mail or HTML reader
// busy too long is stopped from outside (worker.terminate) and filed whole instead of freezing the page at
// every opening (Prüfrunde 5).
import { mailDetails, mailFiles, parseMail } from "./mail-view";
import { subjectWords, type SplitFile } from "./mail-split";

export type MailParseAnswer = { ok: true; details: ReturnType<typeof mailDetails>; files: SplitFile[]; secret: boolean } | { ok: false };

self.onmessage = async (event: MessageEvent<{ bytes: Uint8Array; word: string; secretWord: string }>) => {
  try {
    const mail = await parseMail(event.data.bytes);
    const details = mailDetails(mail);
    // Both words in the whole subject (details.title is cut to 300 characters).
    const words = subjectWords(mail.subject, event.data.word, event.data.secretWord);
    // The attachments only for SPLIT: the mail then becomes several letters.
    const files = words.split ? mailFiles(mail) : [];
    self.postMessage({ ok: true, details, files, secret: words.secret } satisfies MailParseAnswer, { transfer: [...new Set(files.map((f) => f.bytes.buffer as ArrayBuffer))] });
  } catch {
    self.postMessage({ ok: false } satisfies MailParseAnswer);
  }
};
