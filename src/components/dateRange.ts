/** Helpers for the custom date-range window. Dates are calendar days in the local time zone. */

const DAY = 86_400;

/** `YYYY-MM-DD` (the value format of `<input type="date">`) for a unix time, in local time. */
export function toDateInput(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parseDateInput(value: string): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/**
 * Turns two `<input type="date">` values into an inclusive unix-second range: from the start
 * of the first day to the last second of the second, local time.
 */
export function rangeFromInputs(
  fromValue: string,
  toValue: string,
): { from: number; to: number } | { error: string } {
  const from = parseDateInput(fromValue);
  const to = parseDateInput(toValue);
  if (!from || !to) return { error: "Pick both dates." };
  const fromTs = new Date(from[0], from[1] - 1, from[2]).getTime() / 1000;
  const toTs = new Date(to[0], to[1] - 1, to[2], 23, 59, 59).getTime() / 1000;
  if (fromTs > toTs) return { error: "The start date is after the end date." };
  return { from: fromTs, to: toTs };
}

/**
 * Initial values for the picker: the active custom range, or else the last 90 days of the
 * repository's history (clamped to its first commit).
 */
export function defaultRangeInputs(
  repoMinTs: number,
  repoMaxTs: number,
  current: { from: number; to: number } | null,
): { from: string; to: string } {
  if (current) return { from: toDateInput(current.from), to: toDateInput(current.to) };
  return {
    from: toDateInput(Math.max(repoMinTs, repoMaxTs - 90 * DAY)),
    to: toDateInput(repoMaxTs),
  };
}

/** Short toolbar label for a range, e.g. "3 Mar – 9 Apr 2025". */
export function formatRangeLabel(from: number, to: number): string {
  const a = new Date(from * 1000);
  const b = new Date(to * 1000);
  const sameYear = a.getFullYear() === b.getFullYear();
  const day = (d: Date, withYear: boolean) =>
    d.toLocaleDateString(undefined, {
      day: "numeric",
      month: "short",
      ...(withYear ? { year: "numeric" } : {}),
    });
  return `${day(a, !sameYear)} – ${day(b, true)}`;
}
