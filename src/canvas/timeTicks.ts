/**
 * Projects commit columns onto calendar ticks for the temporal ruler.
 *
 * Columns come from a longest-path topological layout, so they are ordinal, not linear in time,
 * and a column can hold commits from different days. Each column is reduced to one representative
 * timestamp (median, then forced non-decreasing left → right), and ticks are placed on the gaps
 * between columns where the calendar period changes. The finest unit whose typical (median) tick
 * gap is at least `minSpacing` screen pixels wins; stragglers closer than that are thinned out.
 */

export type TickUnit = "day" | "week" | "month" | "year";

export const TICK_UNITS: readonly TickUnit[] = ["day", "week", "month", "year"];

export interface ColumnTime {
  col: number;
  /** Unix seconds. */
  ts: number;
}

export interface TimeTick {
  /** Screen x (CSS px). */
  x: number;
  /** Start of the period this tick opens, unix seconds. */
  ts: number;
  label: string;
  /** The next coarser period also changes here (e.g. a month tick on a new year). */
  major: boolean;
}

export interface TimeTickResult {
  unit: TickUnit;
  ticks: TimeTick[];
  /** Coarser period of the leftmost visible column, for a pinned label ("Mar 2025"). */
  context: string | null;
}

export interface TickOptions {
  colToScreenX: (col: number) => number;
  viewWidth: number;
  /** Minimum screen distance between ticks. */
  minSpacing?: number;
  /** Ticks left of this x are dropped (room for the pinned context label). */
  leftReserve?: number;
  /** Use UTC calendar boundaries instead of local time (tests). */
  utc?: boolean;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY_MS = 86_400_000;

/** One representative, non-decreasing timestamp per occupied column, sorted by column. */
export function columnTimes(commits: Iterable<{ column: number; timestamp: number }>): ColumnTime[] {
  const byCol = new Map<number, number[]>();
  for (const c of commits) {
    const list = byCol.get(c.column);
    if (list) list.push(c.timestamp);
    else byCol.set(c.column, [c.timestamp]);
  }
  const cols = [...byCol.keys()].sort((a, b) => a - b);
  const out: ColumnTime[] = [];
  let floor = -Infinity;
  for (const col of cols) {
    const ts = byCol.get(col)!.sort((a, b) => a - b);
    const median = ts[Math.floor((ts.length - 1) / 2)];
    floor = Math.max(floor, median);
    out.push({ col, ts: floor });
  }
  return out;
}

interface Parts {
  y: number;
  m: number;
  d: number;
}

function parts(ts: number, utc: boolean): Parts {
  const date = new Date(ts * 1000);
  return utc
    ? { y: date.getUTCFullYear(), m: date.getUTCMonth(), d: date.getUTCDate() }
    : { y: date.getFullYear(), m: date.getMonth(), d: date.getDate() };
}

/** Calendar day number (days since 1970-01-01 in the chosen calendar). */
function dayNumber(p: Parts): number {
  return Math.floor(Date.UTC(p.y, p.m, p.d) / DAY_MS);
}

/** Week number with weeks starting Monday (1970-01-01 was a Thursday). */
function weekNumber(p: Parts): number {
  return Math.floor((dayNumber(p) + 3) / 7);
}

function periodKey(unit: TickUnit, p: Parts): number {
  switch (unit) {
    case "day":
      return dayNumber(p);
    case "week":
      return weekNumber(p);
    case "month":
      return p.y * 12 + p.m;
    case "year":
      return p.y;
  }
}

function coarser(unit: TickUnit): TickUnit | null {
  switch (unit) {
    case "day":
    case "week":
      return "month";
    case "month":
      return "year";
    case "year":
      return null;
  }
}

/** Start of the period containing `p`, as calendar parts. */
function periodStart(unit: TickUnit, p: Parts): Parts {
  switch (unit) {
    case "day":
      return p;
    case "week": {
      const monday = (weekNumber(p) * 7 - 3) * DAY_MS;
      const d = new Date(monday);
      return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate() };
    }
    case "month":
      return { y: p.y, m: p.m, d: 1 };
    case "year":
      return { y: p.y, m: 0, d: 1 };
  }
}

function toTs(p: Parts, utc: boolean): number {
  return (utc ? Date.UTC(p.y, p.m, p.d) : new Date(p.y, p.m, p.d).getTime()) / 1000;
}

function tickLabel(unit: TickUnit, start: Parts, major: boolean): string {
  switch (unit) {
    case "day":
      return major ? `${MONTHS[start.m]} ${start.d}` : String(start.d);
    case "week":
      return `${MONTHS[start.m]} ${start.d}`;
    case "month":
      return major ? `${MONTHS[start.m]} ${start.y}` : MONTHS[start.m];
    case "year":
      return String(start.y);
  }
}

function contextLabel(unit: TickUnit, p: Parts): string | null {
  switch (unit) {
    case "day":
    case "week":
      return `${MONTHS[p.m]} ${p.y}`;
    case "month":
      return String(p.y);
    case "year":
      return null;
  }
}

function ticksFor(
  unit: TickUnit,
  cols: { x: number; p: Parts }[],
  utc: boolean,
): TimeTick[] {
  const up = coarser(unit);
  const ticks: TimeTick[] = [];
  for (let i = 1; i < cols.length; i++) {
    const a = cols[i - 1].p;
    const b = cols[i].p;
    if (periodKey(unit, a) === periodKey(unit, b)) continue;
    const major = up === null ? true : periodKey(up, a) !== periodKey(up, b);
    const start = periodStart(unit, b);
    ticks.push({
      x: (cols[i - 1].x + cols[i].x) / 2,
      ts: toTs(start, utc),
      label: tickLabel(unit, start, major),
      major,
    });
  }
  return ticks;
}

/** Median distance between neighbouring ticks; Infinity with fewer than two ticks. */
function typicalGap(ticks: TimeTick[]): number {
  if (ticks.length < 2) return Infinity;
  const gaps = ticks.slice(1).map((t, i) => t.x - ticks[i].x).sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)];
}

/** Drop ticks closer than `spacing` to the previous kept one, preferring major ticks. */
function thin(ticks: TimeTick[], spacing: number): TimeTick[] {
  const kept: TimeTick[] = [];
  for (const t of ticks) {
    const prev = kept[kept.length - 1];
    if (!prev || t.x - prev.x >= spacing) kept.push(t);
    else if (t.major && !prev.major) kept[kept.length - 1] = t;
  }
  return kept;
}

export function computeTimeTicks(columns: readonly ColumnTime[], opts: TickOptions): TimeTickResult {
  const { colToScreenX, viewWidth, minSpacing = 64, leftReserve = 0, utc = false } = opts;

  // Columns are sorted and screen x grows with them: find the visible run by bisection, keeping
  // one column beyond each edge so a boundary just inside the view is still detected.
  const firstAtOrRightOf = (x: number) => {
    let lo = 0;
    let hi = columns.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (colToScreenX(columns[mid].col) < x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const first = firstAtOrRightOf(0);
  const last = firstAtOrRightOf(viewWidth + 1e-9) - 1;
  if (first >= columns.length || last < first) return { unit: "year", ticks: [], context: null };
  const lo = Math.max(0, first - 1);
  const hi = Math.min(columns.length - 1, last + 1);
  // Zoomed out, a screen pixel can hold hundreds of columns (vscode: 160k columns on screen).
  // A tick can't fall between two columns in the same pixel, so one column per pixel is enough,
  // and keeps the calendar work proportional to the screen instead of the history.
  const cols: { x: number; p: Parts }[] = [];
  let lastPixel = -Infinity;
  for (let i = lo; i <= hi; i++) {
    const x = colToScreenX(columns[i].col);
    const pixel = Math.floor(x);
    if (pixel === lastPixel && i !== hi) continue;
    lastPixel = pixel;
    cols.push({ x, p: parts(columns[i].ts, utc) });
  }

  let unit: TickUnit = "year";
  let ticks: TimeTick[] = [];
  for (const u of TICK_UNITS) {
    const candidate = ticksFor(u, cols, utc);
    if (typicalGap(candidate) >= minSpacing || u === "year") {
      unit = u;
      ticks = candidate;
      break;
    }
  }

  ticks = thin(ticks, minSpacing).filter((t) => t.x >= leftReserve && t.x <= viewWidth);
  return { unit, ticks, context: contextLabel(unit, parts(columns[first].ts, utc)) };
}
