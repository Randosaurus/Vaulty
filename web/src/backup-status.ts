// What the Backup page shows (pure, tested in test/backup.test.ts).
// stored = public backup key on the server, mine = the one derived from this Schlüssel,
// status = pb_data/backup-status.json from the nightly script (null until it has run once).

import type { BackupStatus } from "./api";

/** Same limit as the Wachhund (server/tresor-wachhund): older than this counts as missing. */
export const MAX_AGE_HOURS = 26;

export type BackupState =
  | "off"       // never switched on
  | "foreign"   // set up for another key: future backups could not be opened with mine
  | "waiting"   // switched on, first run still to come
  | "ok"
  | "failed"    // last run failed
  | "stale";    // no successful run for more than a day (timer not running?)

export function backupState(stored: string, mine: string, status: BackupStatus | null, now = new Date()): BackupState {
  if (!stored) return "off";
  if (stored !== mine) return "foreign";
  if (!status || (status.off && !status.last_ok)) return "waiting";
  if (!status.ok && !status.off) return "failed";
  const last = Date.parse(status.last_ok);
  if (isNaN(last)) return "waiting";
  return now.getTime() - last > MAX_AGE_HOURS * 3600_000 ? "stale" : "ok";
}
