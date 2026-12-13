// Compares how different AI models read the same letters, with exactly Vaulty's reading instructions
// (pb_hooks/lib/reader.js). Does not touch the app or its data. Run it from the Vaulty folder.
//
// Usage:
//   node web/tools/ai-probe.mjs --list                       Mistral models that read images (needs the Mistral key)
//   node web/tools/ai-probe.mjs <letter.pdf|.jpg|.png> ...   compare the default models
//   options: --models gpt-6-luna,mistral-small-latest,ocr+mistral-small-latest   --out <folder>   --dry
//   ("ocr+<model>": Mistral OCR reads the pages to text first, then <model> reads that text; --dry sends nothing)
//
// Keys (never printed): config/mistral.env with MISTRAL_API_KEY=..., config/openai.env with OPENAI_API_KEY=...
// A provider without a key is skipped. Results (they contain the letters' content!) go to a new folder in the
// system temp directory unless --out is given; delete it after reading.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const repo = path.resolve(import.meta.dirname, "..", "..");
const reader = createRequire(import.meta.url)(path.join(repo, "pb_hooks", "lib", "reader.js"));

const DEFAULT_MODELS = ["gpt-6-luna", "mistral-small-latest", "mistral-medium-latest"];
// USD per million tokens [input, output]. Mistral Small 4 from docs.mistral.ai/inference/pricing (13.12.2026);
// Medium is not listed there, so its cost shows "?" (the tokens are always there).
const PRICES = {
  "gpt-6-luna": [0.1, 0.5],
  "mistral-small-latest": [0.15, 0.6],
};
// Mistral OCR 4.1: USD 4 per 1,000 pages (docs.mistral.ai/inference/pricing, 13.12.2026).
const OCR_MODEL = "mistral-ocr-latest";
const OCR_PRICE_PER_PAGE = 0.004;
const TIME_LIMIT = 5 * 60_000; // as in the app (web/src/ai.ts)

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const files = args.filter((a, i) => !a.startsWith("--") && !["--models", "--out"].includes(args[i - 1]));
const models = (option("--models") ?? DEFAULT_MODELS.join(",")).split(",").map((m) => m.trim()).filter(Boolean);
const dry = flag("--dry");

function readKey(file, name) {
  const full = path.join(repo, "config", file);
  if (!fs.existsSync(full)) return "";
  for (const line of fs.readFileSync(full, "utf8").replace(/^﻿/, "").split(/\r?\n/)) {
    const match = /^\s*([A-Z_]+)\s*=(.*)$/.exec(line);
    if (match && match[1] === name) return match[2].trim();
  }
  return "";
}
const keys = { mistral: readKey("mistral.env", "MISTRAL_API_KEY"), openai: readKey("openai.env", "OPENAI_API_KEY") };
const providerOf = (model) => (/^(gpt-|o\d)/.test(model) ? "openai" : "mistral");

async function post(url, key, body) {
  const request = new AbortController();
  const timer = setTimeout(() => request.abort(), TIME_LIMIT);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
      body: JSON.stringify(body),
      signal: request.signal,
    });
    const j = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, j };
  } finally {
    clearTimeout(timer);
  }
}

if (flag("--list")) {
  if (!keys.mistral) {
    console.error("No Mistral key: enter it in config/mistral.env as MISTRAL_API_KEY=...");
    process.exit(1);
  }
  const res = await fetch("https://api.mistral.ai/v1/models", { headers: { Authorization: "Bearer " + keys.mistral } });
  if (!res.ok) {
    console.error(`Mistral: error ${res.status}`);
    process.exit(1);
  }
  const { data } = await res.json();
  const vision = data.filter((m) => m.capabilities?.vision && m.capabilities?.completion_chat);
  for (const m of vision.sort((a, b) => a.id.localeCompare(b.id))) {
    console.log(`${m.id.padEnd(32)} ${m.deprecation ? "deprecated " + m.deprecation : ""}${m.aliases?.length ? " aliases: " + m.aliases.join(", ") : ""}`);
  }
  process.exit(0);
}
if (!files.length) {
  console.log("Usage: node web/tools/ai-probe.mjs <letter.pdf|.jpg|.png> ... [--models a,b] [--out folder] [--dry] | --list");
  process.exit(1);
}

const MIME = { ".pdf": "application/pdf", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

function dataUrl(file) {
  const mime = MIME[path.extname(file).toLowerCase()];
  if (!mime) throw new Error(`${file}: only PDF, JPG, PNG or WEBP`);
  return { mime, data: `data:${mime};base64,${fs.readFileSync(file).toString("base64")}` };
}

/** The user message as each provider expects it: pages first (or their OCR text), then Vaulty's instruction. */
function contentFor(provider, file, ocrText) {
  if (ocrText !== undefined) {
    return [{ type: "text", text: `Text of the document, recognized page by page:\n\n${ocrText}` }, { type: "text", text: reader.INSTRUCTION }];
  }
  const { mime, data } = dataUrl(file);
  let page;
  if (provider === "openai") {
    page = mime === "application/pdf"
      ? { type: "file", file: { filename: "brief-1.pdf", file_data: data } }
      : { type: "image_url", image_url: { url: data } };
  } else {
    page = mime === "application/pdf" ? { type: "document_url", document_url: data } : { type: "image_url", image_url: data };
  }
  return [page, { type: "text", text: reader.INSTRUCTION }];
}

function requestFor(model, file, ocrText) {
  const provider = providerOf(model);
  const body = {
    model,
    messages: [{ role: "system", content: reader.SYSTEM_PROMPT }, { role: "user", content: contentFor(provider, file, ocrText) }],
    response_format: { type: "json_schema", json_schema: { name: "tresor_letter", strict: true, schema: reader.SCHEMA } },
  };
  if (provider === "openai") Object.assign(body, { reasoning_effort: "low", store: false });
  const url = provider === "openai" ? "https://api.openai.com/v1/chat/completions" : "https://api.mistral.ai/v1/chat/completions";
  return { provider, url, body };
}

const cost = (model, usage) => {
  const price = PRICES[model];
  if (!price || !usage) return null;
  return ((usage.prompt_tokens || 0) * price[0] + (usage.completion_tokens || 0) * price[1]) / 1e6;
};

const outDir = option("--out") ?? path.join(os.tmpdir(), `vaulty-ai-probe-${new Date().toISOString().replace(/[:.]/g, "-")}`);
if (!dry) fs.mkdirSync(outDir, { recursive: true });
const report = [];

for (const file of files) {
  const name = path.basename(file);
  report.push(`## ${name}\n`);
  const rows = [];
  for (const model of models) {
    // "ocr+<chat model>": Mistral OCR turns the pages into text first, then the chat model reads that text.
    const viaOcr = model.startsWith("ocr+");
    const chatModel = viaOcr ? model.slice(4) : model;
    const provider = viaOcr ? "mistral" : providerOf(chatModel);
    if (dry) {
      const { body } = requestFor(chatModel, file);
      console.log(`${name} -> ${model}: ${provider}, request ${Math.round(JSON.stringify(body).length / 1024)} KB`);
      continue;
    }
    if (!keys[provider]) {
      console.log(`${name} -> ${model}: skipped, no ${provider} key in config/`);
      continue;
    }
    process.stdout.write(`${name} -> ${model} ... `);
    const started = performance.now();
    let result;
    try {
      let ocrText, ocrPages = 0;
      if (viaOcr) {
        const { mime, data } = dataUrl(file);
        const document = mime === "application/pdf" ? { type: "document_url", document_url: data } : { type: "image_url", image_url: data };
        const ocr = await post("https://api.mistral.ai/v1/ocr", keys.mistral, { model: OCR_MODEL, document, include_image_base64: false });
        if (!ocr.ok) throw new Error(`OCR error ${ocr.status}: ${String(ocr.j.message ?? ocr.j.detail ?? ocr.j.error?.message ?? "").slice(0, 300)}`);
        ocrText = (ocr.j.pages ?? []).map((p, i) => `--- Seite ${i + 1} ---\n${p.markdown ?? ""}`).join("\n\n");
        ocrPages = ocr.j.usage_info?.pages_processed ?? (ocr.j.pages ?? []).length;
        fs.writeFileSync(path.join(outDir, `${name}.ocr.md`), ocrText);
      }
      const { url, body } = requestFor(chatModel, file, ocrText);
      const { ok, status, j } = await post(url, keys[provider], body);
      const seconds = (performance.now() - started) / 1000;
      if (!ok) {
        const message = String(j.error?.message ?? j.message ?? j.detail ?? "").slice(0, 300);
        result = { model, error: `error ${status}${message ? ": " + message : ""}`, seconds };
      } else {
        const text = j.choices?.[0]?.message?.content ?? "";
        let answer = null;
        try { answer = JSON.parse(text); } catch { /* reported below */ }
        const chatCost = cost(chatModel, j.usage);
        const total = viaOcr ? (chatCost == null ? null : chatCost + ocrPages * OCR_PRICE_PER_PAGE) : chatCost;
        result = { model, seconds, usage: j.usage, ocrPages: viaOcr ? ocrPages : undefined, cost: total, answer, raw: answer ? undefined : text };
      }
    } catch (err) {
      result = { model, error: err.name === "AbortError" ? "no answer within 5 minutes" : String(err.message), seconds: (performance.now() - started) / 1000 };
    }
    console.log(result.error ? result.error : `${result.seconds.toFixed(1)} s`);
    fs.writeFileSync(path.join(outDir, `${name}.${model}.json`), JSON.stringify(result, null, 2));
    rows.push(result);
  }
  if (dry) continue;

  const cell = (v) => String(v ?? "").replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\n/g, " ");
  const line = (label, pick) => `| ${label} | ${rows.map((r) => cell(r.error ? (label === "Fehler" ? r.error : "") : pick(r))).join(" | ")} |`;
  report.push(`| | ${rows.map((r) => r.model).join(" | ")} |`, `|---|${rows.map(() => "---").join("|")}|`);
  report.push(
    line("Fehler", () => ""),
    line("Dauer", (r) => `${r.seconds.toFixed(1)} s`),
    line("Tokens ein/aus", (r) => `${r.usage?.prompt_tokens ?? "?"} / ${r.usage?.completion_tokens ?? "?"}`),
    line("Kosten (USD)", (r) => (r.cost == null ? "?" : r.cost.toFixed(5))),
    line("Antwort lesbar", (r) => (r.answer ? "ja" : "NEIN")),
    line("Titel", (r) => r.answer?.title),
    line("Absender", (r) => r.answer?.sender),
    line("Datum", (r) => r.answer?.document_date),
    line("Ordner", (r) => r.answer?.folder),
    line("Frist", (r) => (r.answer ? `${r.answer.deadline || "-"} (${r.answer.deadline_kind})` : "")),
    line("Codes / beendet", (r) => (r.answer ? `${r.answer.has_codes} / ${r.answer.contract_ended}` : "")),
    line("Angaben", (r) => r.answer?.facts?.map((f) => `${f.label}: ${f.value}`).join("; ")),
    line("Stichwörter", (r) => r.answer?.keywords?.join(", ")),
    line("Zusammenfassung", (r) => r.answer?.summary),
    line("Abschrift (Zeichen)", (r) => r.answer?.full_text?.length),
    "",
  );
}

if (!dry) {
  const reportFile = path.join(outDir, "vergleich.md");
  fs.writeFileSync(reportFile, `# KI-Vergleich\n\nModelle: ${models.join(", ")}\n\n${report.join("\n")}\n`);
  console.log(`\nVergleich: ${reportFile}\n(enthält Inhalte der Briefe: nach dem Lesen den Ordner löschen)`);
}
