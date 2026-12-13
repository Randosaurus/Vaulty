// Calendar dates (deadlines) must show the same day in every timezone (Prüfbericht 03, N4).
// Run in child processes with a fixed TZ, because Node reads TZ only at start.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const datesUrl = new URL("../src/dates.ts", import.meta.url).href;

function inZone(tz: string, code: string): string {
  return execFileSync(process.execPath, ["--input-type=module", "-e", code], {
    env: { ...process.env, TZ: tz },
    encoding: "utf8",
  }).trim();
}

test("Zeitzone wirkt im Testprozess überhaupt (sonst wäre der Test wertlos)", () => {
  const offsets = ["Europe/Berlin", "Pacific/Auckland", "Pacific/Kiritimati", "America/New_York"].map((tz) =>
    inZone(tz, "console.log(new Date('2026-07-01T00:00:00Z').getTimezoneOffset())")
  );
  assert.equal(new Set(offsets).size, 4, offsets.join(","));
});

test("Frist: gleiches Datum und gleicher Abstand in jeder Zeitzone", () => {
  const code = `
    const { formatDay, daysUntil } = await import(${JSON.stringify(datesUrl)});
    const out = [];
    for (const d of ["2026-12-04", "2026-12-31", "2027-01-01", "2028-02-29", "2027-03-28", "2027-10-31"]) {
      const v = d + " 12:00:00.000Z";
      const [y, m, day] = d.split("-").map(Number);
      const now = new Date(y, m - 1, day, 23, 30); // late evening of the same local day
      out.push(formatDay(v) + "|" + daysUntil(v, now) + "|" + daysUntil(v, new Date(y, m - 1, day - 1, 8)));
    }
    console.log(out.join(";"));`;
  const expected = "04.12.2026|0|1;31.12.2026|0|1;01.01.2027|0|1;29.02.2028|0|1;28.03.2027|0|1;31.10.2027|0|1";
  for (const tz of ["Europe/Berlin", "America/New_York", "Pacific/Auckland", "Pacific/Kiritimati", "Pacific/Pago_Pago"]) {
    assert.equal(inZone(tz, code), expected, tz);
  }
});

