import PostalMime, { type Email } from "postal-mime";
import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import type { Page } from "./letters";
import { emptyMeta, normDate } from "./letter.ts";
import type { SplitFile } from "./mail-split.ts";
import type { MailLayout } from "./mail-frames.ts";

export const MAIL_MIME = "message/rfc822";

export function parseMail(bytes: Uint8Array): Promise<Email> {
  return PostalMime.parse(bytes, { maxPartCount: 150, maxNestingDepth: 20, maxRfc822NestingDepth: 3, maxHeadersSize: 128 * 1024 });
}

function plainBody(mail: Email): string {
  if (mail.text?.trim()) return mail.text;
  if (!mail.html) return "";
  const tree = parseFragment(mail.html);
  const text: string[] = [];
  function read(node: DefaultTreeAdapterTypes.ChildNode, depth: number): void {
    if (depth > 100) return;
    if ("value" in node) { text.push(node.value); return; }
    if (!("tagName" in node) || /^(script|style|svg|template|head|noscript)$/.test(node.tagName)) return;
    node.childNodes.forEach((child) => read(child, depth + 1));
    if (/^(br|p|div|li|tr|h[1-6])$/.test(node.tagName)) text.push("\n");
  }
  tree.childNodes.forEach((node) => read(node, 0));
  return text.join("").trim();
}

function sender(mail: Email): string {
  const from = mail.from;
  return from?.address ? (from.name ? `${from.name} <${from.address}>` : from.address) : from?.name || "";
}

export function mailDetails(mail: Email) {
  const title = mail.subject?.replace(/\s+/g, " ").trim().slice(0, 300) || "Mail ohne Betreff";
  const date = mail.date?.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  return { title, meta: { ...emptyMeta(), sender: sender(mail).slice(0, 300), doc_date: normDate(date), full_text: plainBody(mail).slice(0, 120000) } };
}

function readableMailBody(body: string): string {
  const limit = 120000;
  return body.length > limit ? body.slice(0, limit) + "\n\n(Vollständiger Text in der Original-Mail.)" : body;
}

export function safeFilename(name: string, fallback = "Anhang"): string {
  return name.replace(/[\x00-\x1f\x7f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\\/:*?"<>|]+/g, "_").trim().slice(0, 180) || fallback;
}

/** Match actual signatures, never render a file as HTML/SVG or trust its mail-supplied type. */
export function visualMime(bytes: Uint8Array): string {
  const begins = (...signature: number[]) => signature.every((b, i) => bytes[i] === b);
  if (begins(37, 80, 68, 70, 45)) return "application/pdf";
  if (begins(255, 216, 255)) return "image/jpeg";
  if (begins(137, 80, 78, 71, 13, 10, 26, 10)) return "image/png";
  if (begins(82, 73, 70, 70) && [87, 69, 66, 80].every((b, i) => bytes[8 + i] === b)) return "image/webp";
  return "application/octet-stream";
}

async function bodyPdf(title: string, header: string[], body: string): Promise<{ bytes: Uint8Array<ArrayBuffer>; layout: MailLayout }> {
  const { PDFDocument } = await import("@cantoo/pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  const canvas = document.createElement("canvas");
  canvas.width = 992;
  canvas.height = 1403;
  const ctx = canvas.getContext("2d")!;
  const pad = 70;
  const width = canvas.width - 2 * pad;
  const lineHeight = 28;
  let y = pad;
  let pageNo = 0;
  const layout: MailLayout = { width: canvas.width, height: canvas.height, lines: [] };
  const write = (line: string) => {
    ctx.fillText(line, pad, y);
    layout.lines.push({ page: pageNo, text: line, x: pad, y, h: lineHeight, font: ctx.font });
  };

  const clear = () => {
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#161616";
    ctx.textBaseline = "top";
    y = pad;
  };
  const addPage = async () => {
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) =>
      b ? resolve(b) : reject(new Error("Mailseite konnte nicht erstellt werden.")), "image/png"));
    const img = await pdf.embedPng(await blob.arrayBuffer());
    const page = pdf.addPage([595.28, 841.89]);
    page.drawImage(img, { x: 0, y: 0, width: 595.28, height: 841.89 });
    pageNo++;
    clear();
  };
  const draw = async (value: string, font: string) => {
    ctx.font = font;
    for (const paragraph of value.split(/\r?\n/)) {
      let line = "";
      for (const word of paragraph.split(/\s+/)) {
        const next = line ? line + " " + word : word;
        if (ctx.measureText(next).width <= width) { line = next; continue; }
        if (line) {
          if (y + lineHeight > canvas.height - pad) await addPage();
          write(line);
          y += lineHeight;
        }
        line = "";
        for (const char of word) {
          if (ctx.measureText(line + char).width > width) {
            if (y + lineHeight > canvas.height - pad) await addPage();
            write(line);
            y += lineHeight;
            line = "";
          }
          line += char;
        }
      }
      if (y + lineHeight > canvas.height - pad) await addPage();
      write(line);
      y += lineHeight;
    }
  };
  clear();
  await draw(title, "bold 23px sans-serif");
  y += 14;
  await draw(header.join("\n"), "17px sans-serif");
  y += 22;
  await draw(body || "(Diese Mail enthält keinen Nachrichtentext.)", "19px sans-serif");
  await addPage();
  return { bytes: new Uint8Array(await pdf.save()), layout };
}


/** The attachments of a parsed mail for SPLIT (mail-split.ts): bytes, type from the file itself, safe name. */
export function mailFiles(mail: Email): SplitFile[] {
  return mail.attachments.map((file, i) => {
    const content = file.content;
    const bytes = typeof content === "string" ? new TextEncoder().encode(content) : new Uint8Array(content instanceof ArrayBuffer ? content : content.slice().buffer);
    const mime = visualMime(bytes);
    const fallback = mime === "application/pdf" ? `Anhang ${i + 1}.pdf` : `Anhang ${i + 1}`;
    return { bytes, mime, filename: safeFilename(file.filename || "", fallback), related: file.related === true };
  });
}

export async function expandMail(raw: Page): Promise<Page[]> {
  const original: Page = { ...raw, mime: "application/octet-stream", filename: "Original-Mail.eml" };
  try {
    const mail = await parseMail(raw.bytes);
    const { title } = mailDetails(mail);
    const body = plainBody(mail);
    const previewLimit = 80000;
    const shortened = body.length > previewLimit || body.split("\n", 3001).length > 3000;
    const text = shortened
      ? body.slice(0, previewLimit).split("\n", 3000).join("\n") + "\n\n(Vollständiger Text in der Original-Mail.)"
      : body;
    const date = mail.date ? new Date(mail.date) : null;
    const header = [
      `Von: ${sender(mail) || "Unbekannt"}`,
      `Gesendet: ${date && !isNaN(date.getTime()) ? date.toLocaleString("de-DE") : "Unbekannt"}`,
    ];
    const mailText = { header: [`Betreff: ${title}`, ...header].join("\n"), body: readableMailBody(body) };
    const attachments = mail.attachments.map((file, i) => {
      const content = file.content;
      const bytes = typeof content === "string" ? new TextEncoder().encode(content) : new Uint8Array(content instanceof ArrayBuffer ? content : content.slice().buffer);
      const mime = visualMime(bytes);
      const fallback = mime === "application/pdf" ? `Anhang ${i + 1}.pdf` : `Anhang ${i + 1}`;
      return { bytes, mime, filename: safeFilename(file.filename || "", fallback) };
    });
    try {
      const { bytes, layout } = await bodyPdf(title, header, text);
      return [{ mime: "application/pdf", bytes, mailBody: true, mailText, mailLayout: layout }, ...attachments, ...(shortened ? [original] : [])];
    } catch {
      // The parsed source remains usable even if generating the display PDF fails.
      return [{ ...original, mailText }, ...attachments];
    }
  } catch {
    return [original];
  }
}
