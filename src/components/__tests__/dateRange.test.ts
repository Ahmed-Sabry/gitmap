import { describe, expect, it } from "vitest";
import { defaultRangeInputs, rangeFromInputs, toDateInput } from "../dateRange";

const local = (y: number, m: number, d: number, h = 0, min = 0, s = 0) =>
  new Date(y, m - 1, d, h, min, s).getTime() / 1000;

describe("date range helpers", () => {
  it("formats unix times as local YYYY-MM-DD", () => {
    expect(toDateInput(local(2025, 3, 9, 23, 30))).toBe("2025-03-09");
    expect(toDateInput(local(2025, 12, 1))).toBe("2025-12-01");
  });

  it("covers whole days, inclusive of the end date", () => {
    expect(rangeFromInputs("2025-03-01", "2025-03-09")).toEqual({
      from: local(2025, 3, 1),
      to: local(2025, 3, 9, 23, 59, 59),
    });
    // A single day is a valid range.
    expect(rangeFromInputs("2025-03-09", "2025-03-09")).toEqual({
      from: local(2025, 3, 9),
      to: local(2025, 3, 9, 23, 59, 59),
    });
  });

  it("rejects missing or reversed dates", () => {
    expect(rangeFromInputs("", "2025-03-09")).toEqual({ error: "Pick both dates." });
    expect(rangeFromInputs("2025-03-10", "2025-03-09")).toEqual({
      error: "The start date is after the end date.",
    });
  });

  it("defaults to the active range, else the repository's last 90 days", () => {
    const max = local(2025, 6, 30, 12);
    expect(defaultRangeInputs(local(2020, 1, 1), max, null)).toEqual({
      from: toDateInput(max - 90 * 86_400),
      to: "2025-06-30",
    });
    // A young repository starts at its first commit.
    expect(defaultRangeInputs(local(2025, 6, 1), max, null).from).toBe("2025-06-01");
    expect(
      defaultRangeInputs(0, max, { from: local(2024, 2, 3), to: local(2024, 5, 6, 23, 59, 59) }),
    ).toEqual({ from: "2024-02-03", to: "2024-05-06" });
  });
});
