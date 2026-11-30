import { describe, expect, it } from "vitest";
import type { CommitNode } from "../../types/gitmap";
import { stationKind } from "../layers/commits";
import { mergeLinkPath } from "../layers/connectors";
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
    // A merge down from the parent is as much a merge as a delivery into the target.
    expect(stationKind(commit({ is_merge: true, merge_type: "SyncBackMerge" }))).toBe("interchange");
    expect(stationKind(commit({ merge_type: "SquashInferred" }))).toBe("diamond");
    expect(stationKind(commit({ rebased_hint: true }))).toBe("diamond");
  });
});

describe("mergeLinkPath", () => {
  it("points the arrowhead at the merge commit, from the source lane's side", () => {
    // A parent lane above merged down into a lane below, and a lane below merged up.
    for (const [y1, y2] of [[0, 96], [192, 96]]) {
      const p = mergeLinkPath(100, y1, 400, y2);
      expect(p.ux).toBeGreaterThan(0);
      expect(Math.sign(p.uy)).toBe(Math.sign(y2 - y1));
      expect(Math.hypot(p.ux, p.uy)).toBeCloseTo(1);
      // The point stops short of the commit, on the line of travel into it.
      const gap = Math.hypot(400 - p.tipX, y2 - p.tipY);
      expect(gap).toBeGreaterThan(6.5);
      expect(p.tipX + p.ux * gap).toBeCloseTo(400);
      expect(p.tipY + p.uy * gap).toBeCloseTo(y2);
      // It leaves the source lane straight away instead of running along its track.
      expect(Math.sign(p.c1y - y1)).toBe(Math.sign(y2 - y1));
    }
  });

  it("is a straight run between commits in the same row", () => {
    const p = mergeLinkPath(100, 96, 400, 96);
    expect([p.c1y, p.c2y, p.tipY, p.uy]).toEqual([96, 96, 96, 0]);
    expect(p.ux).toBe(1);
  });
});

describe("minimap transform", () => {
  it("fits and centres bounds, and inverts", () => {
    const bounds = { x: 0, y: 0, width: 2000, height: 500 };
    const t = getMinimapTransform(bounds, 196, 112);
    expect(t.scaleX).toBeCloseTo((196 - 12) / 2000);
    expect(t.scaleY).toBe(t.scaleX);
    // centre of the world lands in the centre of the minimap
    expect(t.offsetX + 1000 * t.scaleX).toBeCloseTo(98);
    expect(t.offsetY + 250 * t.scaleY).toBeCloseTo(56);
    const w = minimapToWorld(t, 98, 56);
    expect(w.x).toBeCloseTo(1000);
    expect(w.y).toBeCloseTo(250);
  });

  it("stretches a very long history to fill the minimap instead of flattening it", () => {
    const bounds = { x: 0, y: 0, width: 2_600_000, height: 7000 };
    const t = getMinimapTransform(bounds, 196, 112);
    expect(t.scaleX).toBeCloseTo((196 - 12) / 2_600_000);
    expect(t.scaleY).toBeCloseTo((112 - 12) / 7000);
    const w = minimapToWorld(t, 98, 56);
    expect(w.x).toBeCloseTo(1_300_000);
    expect(w.y).toBeCloseTo(3500);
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
