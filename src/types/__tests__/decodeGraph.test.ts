import { describe, expect, it } from "vitest";
import { decodeGraph } from "../decodeGraph";
import type { WireGraphPayload } from "../gitmap";

const wire: WireGraphPayload = {
  repo_id: "r",
  repo_path: "/r",
  repo_name: "r",
  authors: [{ name: "Ada Lovelace", initials: "AL" }],
  branches: [
    {
      id: "trunk:main",
      display_name: "main",
      kind: "Trunk",
      status: "Trunk",
      name_source: "Ref",
      refs: ["main"],
      tip_commit_sha: "c".repeat(40),
      commits: [0, 2],
      swimlane_row: 0,
      start_col: 0,
      end_col: 2,
      first_ts: 1,
      last_ts: 3,
    },
    {
      id: "ghost:" + "b".repeat(40),
      display_name: "feature/x",
      kind: "Ghost",
      status: "MergedAndDeleted",
      name_source: "MergeMessage",
      fork_commit_sha: "a".repeat(40),
      tip_commit_sha: "b".repeat(40),
      direct_merge_commit_sha: "c".repeat(40),
      target_branch_id: "trunk:main",
      parent_branch_id: "trunk:main",
      commits: [1],
      swimlane_row: 1,
      start_col: 1,
      end_col: 1,
      first_ts: 2,
      last_ts: 2,
    },
  ],
  commits: [
    { sha: "a".repeat(40), author: 0, timestamp: 1, committer_timestamp: 1, summary: "init", branch: 0, index_in_branch: 0, column: 0 },
    { sha: "b".repeat(40), author: 0, timestamp: 2, committer_timestamp: 2, summary: "work", parents: [0], branch: 1, index_in_branch: 0, column: 1 },
    {
      sha: "c".repeat(40), author: 0, timestamp: 3, committer_timestamp: 3, summary: "merge",
      parents: [0, 1], branch: 0, index_in_branch: 1, column: 2, is_merge: true, merge_type: "ForwardMerge",
    },
  ],
  edges: [
    { id: "edge:c:b", from_branch: 1, to_branch: 0, source_tip: 1, merge_commit: 2, merge_type: "ForwardMerge", is_inferred: false },
  ],
  total_commits: 3,
  window_commits: 3,
  min_ts: 1,
  max_ts: 3,
  max_col: 2,
  max_row: 1,
};

describe("decodeGraph", () => {
  const g = decodeGraph(wire);

  it("resolves indices to SHAs and branch ids", () => {
    expect(g.branches[0].commit_shas).toEqual(["a".repeat(40), "c".repeat(40)]);
    expect(g.commits[2].parent_shas).toEqual(["a".repeat(40), "b".repeat(40)]);
    expect(g.commits[1].owning_branch_id).toBe("ghost:" + "b".repeat(40));
    expect(g.edges[0]).toMatchObject({
      from_branch_id: "ghost:" + "b".repeat(40),
      to_branch_id: "trunk:main",
      source_tip_sha: "b".repeat(40),
      merge_commit_sha: "c".repeat(40),
    });
  });

  it("fills omitted defaults and derived fields", () => {
    const c = g.commits[0];
    expect(c).toMatchObject({
      short_sha: "aaaaaaa",
      author: "Ada Lovelace",
      author_initials: "AL",
      merge_type: "None",
      is_merge: false,
      rebased_hint: false,
      tags: [],
      refs: [],
      pr_number: null,
      parent_shas: [],
      swimlane_row: 0,
    });
    expect(g.commits[1].swimlane_row).toBe(1);
    expect(g.branches[0]).toMatchObject({ fork_commit_sha: null, pr_number: null, parent_branch_id: null });
  });

  it("attaches outgoing edges to their source branch", () => {
    expect(g.branches[1].merge_edges.map((e) => e.id)).toEqual(["edge:c:b"]);
    expect(g.branches[0].merge_edges).toEqual([]);
  });
});
