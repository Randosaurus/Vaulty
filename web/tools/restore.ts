// Open a Tresor backup with the Notfallcode alone (no server, no device needed).
//   cd web
//   node tools/restore.ts <Ordner mit tresor.tar.age und notfall.json>
// Writes tresor.tar next to the box: the PocketBase data folder (pb_data) as it was that night.
// The letters inside stay locked as always; the app opens them again with the Notfallcode.
// Careful with tresor.tar: account data and titles inside are readable once the outer lock is off.
// The box is read and written in pieces (Prüfrunde 2, B3): a backup of any size needs little memory.
import { createReadStream } from "node:fs";
import { open, readFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebStream } from "node:stream/web";
import { createInterface } from "node:readline/promises";
import { Decrypter } from "age-encryption";
import { normalizeCode, invalidCodeChar, openWithCode, type Wrap } from "../src/vault.ts";
import { backupIdentity } from "../src/backup.ts";

interface Sidecar {
  format: number;
  created: string;
  vaults: { user_id: string; emergency: Wrap | string }[];
}

async function main(): Promise<void> {
  const dir = process.argv[2];
  if (!dir) throw new Error("Bitte den Ordner mit tresor.tar.age und notfall.json angeben.");
  const sidecar = JSON.parse(await readFile(join(dir, "notfall.json"), "utf8")) as Sidecar;
  if (sidecar.format !== 1) throw new Error("Unbekanntes Backup-Format " + sidecar.format);
  const box = join(dir, "tresor.tar.age");
  console.log(`Backup vom ${sidecar.created}, ${((await stat(box)).size / 1e6).toFixed(1)} MB.`);

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const typed = await rl.question("Notfallcode: ");
  rl.close();
  // Visible while typing (as the owner wants it), but gone from the window afterwards (Prüfrunde 3, A14).
  if (process.stdout.isTTY) process.stdout.write("\x1b[1A\x1b[2K\rNotfallcode: (eingegeben)\n");
  const bad = invalidCodeChar(typed);
  const code = normalizeCode(typed);
  if (bad) throw new Error(`„${bad}“ kommt im Notfallcode nicht vor.`);
  if (!code) throw new Error("Der Notfallcode hat 24 Zeichen.");

  console.log("Öffne den Schlüssel (dauert ein paar Sekunden) …");
  const decrypter = new Decrypter();
  let opened = 0;
  for (const v of sidecar.vaults) {
    const wrap = typeof v.emergency === "string" ? (JSON.parse(v.emergency) as Wrap) : v.emergency;
    try {
      const raw = await openWithCode(wrap, code, v.user_id);
      decrypter.addIdentity(await backupIdentity(raw));
      raw.fill(0); // the Schlüssel itself is not needed any more
      opened++;
    } catch {
      // not this vault's code
    }
  }
  if (!opened) throw new Error("Der Notfallcode passt nicht zu diesem Backup.");

  console.log("Entschlüssele das Backup …");
  const out = join(dir, "tresor.tar");
  const part = out + ".teil"; // renamed only when complete: a half-written file is never taken for the backup
  // A fresh file only ("wx"), never into one that is already there or a link placed there; mode 0o600:
  // readable only for you (Linux/Mac). Only a file made here is removed again (Prüfrunde 3, A14).
  let file;
  try {
    file = await open(part, "wx", 0o600);
  } catch (err) {
    if ((err as { code?: string }).code !== "EEXIST") throw err;
    throw new Error(`Die Datei ${part} gibt es schon, vermutlich von einem abgebrochenen Lauf. Bitte ansehen, löschen und erneut starten.`);
  }
  const input = Readable.toWeb(createReadStream(box)) as unknown as ReadableStream<Uint8Array>;
  try {
    const tar = await decrypter.decrypt(input);
    await pipeline(Readable.fromWeb(tar as unknown as WebStream<Uint8Array>), file.createWriteStream());
  } catch (err) {
    await file.close().catch(() => {});
    await rm(part, { force: true });
    throw err;
  }
  await rename(part, out);
  console.log(`Fertig: ${out}`);
  console.log(`Auspacken: tar -xf "${out}" (ergibt den Ordner tresor/ mit data.db und storage/).`);
}

main().catch((err) => {
  console.error("Fehler: " + (err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
