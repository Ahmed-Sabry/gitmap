import { describe, expect, it } from "vitest";
import type { BranchContainer } from "../../types/gitmap";
import { groupLanesByName } from "../laneGroups";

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
