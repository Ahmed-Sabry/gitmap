// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LineageInfo } from "../../types/gitmap";
import { easeOutCubic, SPOTLIGHT_MS, useSpotlightTransition } from "../useSpotlightTransition";

const A = { commit_sha: "a" } as LineageInfo;
const B = { commit_sha: "b" } as LineageInfo;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe("useSpotlightTransition", () => {
  it("eases in over ~150ms", () => {
    const { result, rerender } = renderHook(({ l }) => useSpotlightTransition(l), {
      initialProps: { l: null as LineageInfo | null },
    });
    expect(result.current).toEqual({ lineage: null, progress: 0 });

    rerender({ l: A });
    expect(result.current.lineage).toBe(A);
    advance(SPOTLIGHT_MS / 2);
    expect(result.current.progress).toBeGreaterThan(0);
    expect(result.current.progress).toBeLessThan(1);
    advance(SPOTLIGHT_MS);
    expect(result.current.progress).toBe(1);
  });

  it("keeps the outgoing lineage until the fade-out completes", () => {
    const { result, rerender } = renderHook(({ l }) => useSpotlightTransition(l), {
      initialProps: { l: A as LineageInfo | null },
    });
    expect(result.current).toEqual({ lineage: A, progress: 1 });

    rerender({ l: null });
    advance(SPOTLIGHT_MS / 2);
    expect(result.current.lineage).toBe(A);
    expect(result.current.progress).toBeLessThan(1);
    advance(SPOTLIGHT_MS);
    expect(result.current).toEqual({ lineage: null, progress: 0 });
  });

  it("swaps lineages instantly at full strength", () => {
    const { result, rerender } = renderHook(({ l }) => useSpotlightTransition(l), {
      initialProps: { l: A as LineageInfo | null },
    });
    rerender({ l: B });
    expect(result.current).toEqual({ lineage: B, progress: 1 });
  });

  it("easeOutCubic is monotonic from 0 to 1", () => {
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(0.5)).toBeGreaterThan(0.5);
  });
});
