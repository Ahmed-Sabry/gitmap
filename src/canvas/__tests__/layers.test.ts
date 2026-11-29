import { describe, expect, it } from "vitest";
import type { CommitNode } from "../../types/gitmap";
import { stationKind } from "../layers/commits";
import { getMinimapTransform, minimapToWorld } from "../layers/minimap";
import { buildSpotlight, spotAlpha, spotEmphasis } from "../layers/shared";
import type { LineageInfo } from "../../types/gitmap";

function commit(over: Partial<CommitNode>) {
  return { commit: { merge_type: "None", is_merge: false, rebased_hint: false, ...over } as CommitNode, x: 0, y: 0 };
}

describe("stationKind", () => {
  it("picks a glyph per commit role", () => {
    expect(stationKind(commit({}))).toBe("station");
    expect(stationKind(commit({ is_merge: true, merge_type: "ForwardMerge" }))).toBe("interchange");
    expect(stationKind(commit({ is_merge: true, merge_type: "SyncBackMerge" }))).toBe("minor");
    expect(stationKind(commit({ merge_type: "SquashInferred" }))).toBe("diamond");
    expect(stationKind(commit({ rebased_hint: true }))).toBe("diamond");
  });
});

describe("minimap transform", () => {
  it("fits and centres bounds, and inverts", () => {
    const bounds = { x: 0, y: 0, width: 2000, height: 500 };
    const t = getMinimapTransform(bounds, 196, 112);
    expect(t.scale).toBeCloseTo((196 - 12) / 2000);
    // centre of the world lands in the centre of the minimap
    expect(t.offsetX + 1000 * t.scale).toBeCloseTo(98);
    expect(t.offsetY + 250 * t.scale).toBeCloseTo(56);
    const w = minimapToWorld(t, 98, 56);
    expect(w.x).toBeCloseTo(1000);
    expect(w.y).toBeCloseTo(250);
  });
});

describe("spotlight easing", () => {
  const lineage = { highlight_shas: ["a"], highlight_branch_ids: ["b"], highlight_edge_ids: [] } as unknown as LineageInfo;

  it("is inert without lineage", () => {
    const s = buildSpotlight(null, 1);
    expect(s.active).toBe(false);
    expect(spotAlpha(s, false)).toBe(1);
    expect(spotEmphasis(s, true)).toBe(0);
  });

  it("dims the rest progressively and keeps highlights opaque", () => {
    const half = buildSpotlight(lineage, 0.5);
    const full = buildSpotlight(lineage, 1);
    expect(spotAlpha(half, true)).toBe(1);
    expect(spotAlpha(half, false)).toBeGreaterThan(spotAlpha(full, false));
    expect(spotAlpha(full, false)).toBeCloseTo(0.18);
    expect(spotEmphasis(full, true)).toBe(1);
    expect(buildSpotlight(lineage, 0).active).toBe(false);
  });
});
