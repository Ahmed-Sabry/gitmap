import { describe, expect, it } from "vitest";
import type { BranchContainer } from "../../types/gitmap";
import { filterLanes, groupLanesByName, pageWithSelection } from "../laneGroups";

function lane(
  id: string,
  display_name: string,
  name_source: BranchContainer["name_source"] = "MergeMessage",
): BranchContainer {
  return {
    id,
    display_name,
    kind: "Ghost",
    status: "MergedAndDeleted",
    name_source,
    refs: [],
    pr_number: null,
    parent_branch_id: null,
    fork_commit_sha: null,
    tip_commit_sha: id,
    direct_merge_commit_sha: null,
    target_branch_id: null,
    commit_shas: [id],
    merge_edges: [],
    swimlane_row: 0,
    start_col: 0,
    end_col: 0,
    first_ts: 0,
    last_ts: 0,
  };
}

describe("groupLanesByName", () => {
  it("groups repeated names and unnamed fallbacks, keeping first-seen order", () => {
    const groups = groupLanesByName([
      lane("a", "main"),
      lane("b", "feature/x"),
      lane("c", "Merged Branch [ccc1234]", "Fallback"),
      lane("d", "main"),
      lane("e", "Merged Branch [eee1234]", "Fallback"),
    ]);
    expect(groups.map((g) => [g.label, g.lanes.map((l) => l.id)])).toEqual([
      ["main", ["a", "d"]],
      ["feature/x", ["b"]],
      ["Unnamed branches", ["c", "e"]],
    ]);
  });
});

describe("pageWithSelection", () => {
  it("returns everything when under the limit", () => {
    expect(pageWithSelection([1, 2, 3], 5, () => false)).toEqual({ shown: [1, 2, 3], hidden: 0 });
  });

  it("caps at the limit but keeps a selected item from past it", () => {
    const items = Array.from({ length: 10 }, (_, i) => i);
    expect(pageWithSelection(items, 3, (i) => i === 8)).toEqual({ shown: [0, 1, 2, 8], hidden: 6 });
    expect(pageWithSelection(items, 3, (i) => i === 1)).toEqual({ shown: [0, 1, 2], hidden: 7 });
  });
});

describe("filterLanes", () => {
  const lanes = [
    lane("a", "feature/Canvas-Ruler"),
    { ...lane("b", "main"), refs: ["refs/remotes/origin/release-2"] },
    lane("c", "fix/canvas-hud"),
  ];

  it("keeps everything for a blank query", () => {
    expect(filterLanes(lanes, "  ")).toBe(lanes);
  });

  it("matches names case-insensitively, requiring every term", () => {
    expect(filterLanes(lanes, "CANVAS").map((l) => l.id)).toEqual(["a", "c"]);
    expect(filterLanes(lanes, "canvas fix").map((l) => l.id)).toEqual(["c"]);
  });

  it("matches a lane's refs too", () => {
    expect(filterLanes(lanes, "release").map((l) => l.id)).toEqual(["b"]);
  });
});
