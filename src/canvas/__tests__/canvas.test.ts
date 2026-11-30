import { describe, expect, it } from "vitest";
import { buildSceneGeometry, getLodLevel } from "../layoutGeometry";
import {
  MIN_ZOOM,
  clampVertical,
  fitRectInViewport,
  keepPointInView,
  screenToWorld,
  worldToScreen,
  zoomAtPoint,
} from "../viewport";
import type { GraphPayload } from "../../types/gitmap";

describe("viewport math", () => {
  it("round-trips world and screen coordinates", () => {
    const vp = { panX: 120, panY: -40, zoom: 1.5 };
    const screen = worldToScreen(vp, 200, 100);
    const world = screenToWorld(vp, screen.x, screen.y);
    expect(world.x).toBeCloseTo(200);
    expect(world.y).toBeCloseTo(100);
  });

  it("zoomAtPoint keeps cursor world point stationary", () => {
    const vp = { panX: 50, panY: 50, zoom: 1 };
    const before = screenToWorld(vp, 300, 200);
    const next = zoomAtPoint(vp, 300, 200, 1.8);
    const after = screenToWorld(next, 300, 200);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it("fitRectInViewport centers and scales rectangle", () => {
    const vp = fitRectInViewport({ x: 0, y: 0, width: 1000, height: 500 }, 1200, 800, 50);
    expect(vp.zoom).toBeGreaterThan(0.2);
    expect(vp.zoom).toBeLessThanOrEqual(1.35);
  });

  it("fitRectInViewport fits even a very long history, down to the minimum zoom", () => {
    // Shape of a ~9k-commit history.
    const rect = { x: 0, y: 0, width: 1_029_086, height: 4012 };
    const vp = fitRectInViewport(rect, 808, 852, 48);
    expect(vp.zoom).toBeCloseTo((808 - 96) / rect.width);
    expect(worldToScreen(vp, rect.x + rect.width / 2, 0).x).toBeCloseTo(808 / 2);
  });

  it("fitRectInViewport anchors a rect wider than the minimum zoom fits to its newest end and top row", () => {
    const rect = { x: 0, y: 0, width: 1e11, height: 1e8 };
    const vp = fitRectInViewport(rect, 808, 852, 48);
    expect(vp.zoom).toBe(MIN_ZOOM);
    expect(worldToScreen(vp, rect.x + rect.width, 0).x).toBeCloseTo(808 - 48);
    expect(worldToScreen(vp, 0, rect.y).y).toBeCloseTo(48);
  });

  it("clampVertical removes the empty band above the first row and pins short maps to the top", () => {
    const world = { x: 0, y: 0, width: 5000, height: 3000 };
    // Centred on a point near the top: the top row would sit mid-screen.
    const above = clampVertical({ panX: 0, panY: 400, zoom: 1 }, world, 800);
    expect(above.panY).toBe(24);
    const below = clampVertical({ panX: 0, panY: -5000, zoom: 1 }, world, 800);
    expect(below.panY).toBe(800 - 24 - 3000);
    const short = clampVertical({ panX: 0, panY: 300, zoom: 0.1 }, world, 800);
    expect(short.panY).toBe(24);
  });
});

describe("layoutGeometry", () => {
  it("computes LOD levels", () => {
    expect(getLodLevel(0.05)).toBe("overview");
    expect(getLodLevel(0.3)).toBe("macro");
    expect(getLodLevel(0.6)).toBe("mid");
    expect(getLodLevel(1.0)).toBe("micro");
  });

  it("collapses linear intermediate commits when groupLinear is enabled", () => {
    const graph: GraphPayload = {
      repo_id: "r1",
      repo_path: "/tmp/r1",
      repo_name: "r1",
      total_commits: 5,
      window_commits: 5,
      min_ts: 0,
      max_ts: 100,
      max_col: 4,
      max_row: 0,
      edges: [],
      branches: [
        {
          id: "ghost:1",
          display_name: "feature/x",
          kind: "Ghost",
          status: "MergedAndDeleted",
          name_source: "MergeMessage",
          refs: [],
          pr_number: null,
          parent_branch_id: null,
          fork_commit_sha: null,
          tip_commit_sha: "c5",
          direct_merge_commit_sha: null,
          target_branch_id: null,
          commit_shas: ["c1", "c2", "c3", "c4", "c5"],
          merge_edges: [],
          swimlane_row: 0,
          start_col: 0,
          end_col: 4,
          first_ts: 0,
          last_ts: 100,
        },
      ],
      commits: ["c1", "c2", "c3", "c4", "c5"].map((sha, i) => ({
        sha,
        short_sha: sha,
        author: "Dev",
        author_initials: "DE",
        timestamp: i * 10,
        committer_timestamp: i * 10,
        summary: `commit ${i}`,
        parent_shas: [],
        owning_branch_id: "ghost:1",
        index_in_branch: i,
        merge_type: "None",
        column: i,
        swimlane_row: 0,
        is_merge: false,
        rebased_hint: false,
        tags: [],
        refs: [],
        pr_number: null,
      })),
    };

    const scene = buildSceneGeometry(
      graph,
      { groupLinear: true, hideSyncMerges: false, hideStale: false },
      "c3",
      {},
    );
    // Keeps c1 (first), c3 (selected), c5 (tip) -> 2 collapsed (c2, c4)
    expect(scene.commits.map((c) => c.commit.sha)).toEqual(["c1", "c3", "c5"]);
    expect(scene.branches[0].collapsedCount).toBe(2);
  });
});

describe("keepPointInView", () => {
  const vp = { panX: 0, panY: 0, zoom: 2 };

  it("leaves a point that is already inside the margin alone", () => {
    expect(keepPointInView(vp, 100, 100, 800, 600, 50)).toBe(vp);
  });

  it("pans the minimum needed when the view narrows past the point", () => {
    // World x 350 sits at screen x 700; the view shrinks to 600 wide.
    const next = keepPointInView(vp, 350, 100, 600, 600, 50);
    expect(worldToScreen(next, 350, 100).x).toBe(550);
    expect(next.panY).toBe(0);
    expect(next.zoom).toBe(2);
  });

  it("pulls a point back in from the top-left edge too", () => {
    const next = keepPointInView({ panX: -100, panY: -100, zoom: 1 }, 60, 60, 800, 600, 50);
    expect(worldToScreen(next, 60, 60)).toEqual({ x: 50, y: 50 });
  });

  it("centres the point when the view is smaller than twice the margin", () => {
    const next = keepPointInView(vp, 500, 10, 60, 600, 50);
    expect(worldToScreen(next, 500, 10).x).toBe(30);
  });
});
