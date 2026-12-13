// Pure date helpers (no DOM): also run in Node for tests (test/dates.test.ts).
// Timestamps (created, updated) look like "2026-11-03 09:15:00.123Z" and are shown in local time.
// Calendar dates (deadline, date of the letter) are stored as "2026-11-03 12:00:00.000Z" but mean
// just that day, wherever the device is: only the "YYYY-MM-DD" part counts.

export function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value.replace(" ", "T"));
  return isNaN(d.getTime()) ? null : d;
}

/** Calendar date as local midnight of that day. */
export function parseDay(value: string | null | undefined): Date | null {
  const m = value ? value.match(/^(\d{4})-(\d{2})-(\d{2})/) : null;
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return isNaN(d.getTime()) ? null : d;
}

const dateFmt = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
/** Timestamp -> local date. */
export function formatDate(value: string | null | undefined): string {
  const d = parseDate(value);
  return d ? dateFmt.format(d) : "";
}
/** Calendar date -> "03.11.2026". */
export function formatDay(value: string | null | undefined): string {
  const d = parseDay(value);
  return d ? dateFmt.format(d) : "";
}

export function daysUntil(value: string, now = new Date()): number | null {
  const target = parseDay(value);
  if (!target) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

