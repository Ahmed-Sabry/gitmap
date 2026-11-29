import { describe, expect, it } from "vitest";
import { columnTimes, computeTimeTicks, TICK_UNITS, type ColumnTime } from "../timeTicks";

const DAY = 86_400;
const utc = (y: number, m: number, d: number, h = 12) => Date.UTC(y, m - 1, d, h) / 1000;

/** One column per `stepDays`, starting at `start`. */
function series(count: number, stepDays: number, start = utc(2025, 1, 1)): ColumnTime[] {
  return Array.from({ length: count }, (_, col) => ({ col, ts: start + col * stepDays * DAY }));
}

function at(colPx: number, panX = 0) {
  return (col: number) => panX + col * colPx;
}

describe("columnTimes", () => {
  it("takes the median per column and never goes backwards", () => {
    const cols = columnTimes([
      { column: 0, timestamp: 100 },
      { column: 1, timestamp: 300 },
      { column: 1, timestamp: 200 },
      { column: 1, timestamp: 900 },
      { column: 2, timestamp: 50 }, // older than column 1 → clamped up
      { column: 4, timestamp: 1000 },
    ]);
    expect(cols).toEqual([
      { col: 0, ts: 100 },
      { col: 1, ts: 300 },
      { col: 2, ts: 300 },
      { col: 4, ts: 1000 },
    ]);
  });

  it("handles no commits", () => {
    expect(columnTimes([])).toEqual([]);
  });
});

describe("computeTimeTicks", () => {
  it("returns ticks in increasing x and time, never closer than minSpacing", () => {
    for (const colPx of [20, 60, 152, 300]) {
      const r = computeTimeTicks(series(400, 1), {
        colToScreenX: at(colPx),
        viewWidth: 1400,
        minSpacing: 64,
        utc: true,
      });
      for (let i = 1; i < r.ticks.length; i++) {
        expect(r.ticks[i].x - r.ticks[i - 1].x).toBeGreaterThanOrEqual(64);
        expect(r.ticks[i].ts).toBeGreaterThan(r.ticks[i - 1].ts);
      }
      for (const t of r.ticks) {
        expect(t.x).toBeGreaterThanOrEqual(0);
        expect(t.x).toBeLessThanOrEqual(1400);
      }
    }
  });

  it("coarsens as columns get denser on screen", () => {
    const cols = series(800, 1);
    const unitAt = (colPx: number) =>
      computeTimeTicks(cols, { colToScreenX: at(colPx), viewWidth: 1400, utc: true }).unit;
    expect(unitAt(152)).toBe("day");
    expect(unitAt(20)).toBe("week");
    expect(unitAt(6)).toBe("month");
    expect(unitAt(0.5)).toBe("year");
    const order = [152, 20, 6, 0.5].map((px) => TICK_UNITS.indexOf(unitAt(px)));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("places a tick between the columns where the period changes", () => {
    const cols: ColumnTime[] = [
      { col: 0, ts: utc(2025, 1, 30) },
      { col: 1, ts: utc(2025, 1, 31) },
      { col: 2, ts: utc(2025, 2, 3) },
    ];
    const r = computeTimeTicks(cols, { colToScreenX: at(100), viewWidth: 1000, utc: true });
    expect(r.unit).toBe("day");
    expect(r.ticks.map((t) => [t.x, t.label, t.major])).toEqual([
      [50, "31", false],
      [150, "Feb 3", true],
    ]);
    expect(r.context).toBe("Jan 2025");
  });

  it("labels months with the year on year boundaries", () => {
    const cols = series(60, 14, utc(2024, 9, 2));
    const r = computeTimeTicks(cols, { colToScreenX: at(40), viewWidth: 2400, utc: true });
    expect(r.unit).toBe("month");
    expect(r.ticks.find((t) => t.major)?.label).toBe("Jan 2025");
    expect(r.ticks.some((t) => t.label === "Nov")).toBe(true);
  });

  it("opens weeks on Monday", () => {
    const cols = series(120, 1, utc(2025, 3, 1));
    const r = computeTimeTicks(cols, { colToScreenX: at(14), viewWidth: 1600, utc: true });
    expect(r.unit).toBe("week");
    for (const t of r.ticks) expect(new Date(t.ts * 1000).getUTCDay()).toBe(1);
  });

  it("only considers visible columns and honours the left reserve", () => {
    const cols = series(400, 1);
    const panned = computeTimeTicks(cols, {
      colToScreenX: at(152, -152 * 200),
      viewWidth: 1400,
      leftReserve: 80,
      utc: true,
    });
    expect(panned.ticks.length).toBeGreaterThan(0);
    expect(panned.ticks.every((t) => t.x >= 80 && t.x <= 1400)).toBe(true);
    // column 200 is 2025-07-20
    expect(panned.context).toBe("Jul 2025");
  });

  it("is empty when nothing is in view", () => {
    const r = computeTimeTicks(series(10, 1), { colToScreenX: at(100, 5000), viewWidth: 800 });
    expect(r.ticks).toEqual([]);
    expect(r.context).toBeNull();
  });
});
