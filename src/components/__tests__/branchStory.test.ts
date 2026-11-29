import { describe, expect, it } from "vitest";
import type { BranchLink, BranchReview, ReviewCommit } from "../../types/gitmap";
import { buildStory, describeSpan, listNames } from "../branchStory";

const commit = (sha: string, ts: number, extra: Partial<ReviewCommit> = {}): ReviewCommit => ({
  sha,
  short_sha: sha.slice(0, 7),
  summary: `work ${sha}`,
  author: "Ada",
  timestamp: ts,
  parent_count: 1,
  merge_type: "None",
  merged_branch_id: null,
  merged_branch_name: null,
  ...extra,
});

const link = (id: string, name: string, merge: string, tip: string, ts: number, extra: Partial<BranchLink> = {}): BranchLink => ({
  edge_id: id,
  branch_id: `b:${name}`,
  branch_name: name,
  branch_status: "MergedAndDeleted",
  merge_type: "ForwardMerge",
  is_inferred: false,
  merge_commit_sha: merge,
  merge_commit_short_sha: merge.slice(0, 7),
  merge_timestamp: ts,
  merger: "Bob",
  source_tip_sha: tip,
  source_tip_short_sha: tip.slice(0, 7),
  ...extra,
});

function review(over: Partial<BranchReview> = {}): BranchReview {
  const commits = [
    commit("c1", 100),
    commit("c2", 200, { author: "Bob" }),
    commit("m1", 300, { parent_count: 2, merge_type: "ForwardMerge", merged_branch_name: "fix" }),
    commit("c3", 400),
  ];
  return {
    branch_id: "b:feature",
    branch_name: "feature",
    kind: "Ghost",
    status: "MergedAndDeleted",
    name_source: "MergeMessage",
    refs: [],
    pr_number: null,
    tip_sha: "c3",
    total_commits: commits.length,
    commits,
    authors: [
      { name: "Ada", commits: 3 },
      { name: "Bob", commits: 1 },
    ],
    first_ts: 100,
    last_ts: 400,
    taken_from: {
      branch_id: "b:main",
      branch_name: "main",
      base_commit_sha: "base",
      base_commit_short_sha: "base",
      base_commit_summary: "init",
      base_commit_timestamp: 50,
    },
    merged_into: [link("out", "main", "m2", "c3", 500)],
    merged_in: [link("in", "fix", "m1", "x1", 300)],
    merged_in_total: 1,
    pulls: 0,
    children: [
      {
        branch_id: "b:fix",
        branch_name: "fix",
        status: "MergedAndDeleted",
        kind: "Ghost",
        fork_commit_sha: "c2",
        fork_commit_short_sha: "c2",
        fork_timestamp: 210,
        commit_count: 1,
        merged_back: true,
      },
    ],
    children_total: 1,
    destination: {
      is_merged: true,
      direct_target: null,
      downstream_reach: [
        { branch_id: "b:release", branch_name: "release", via_merge_sha: "r1", via_merge_short_sha: "r1", merge_timestamp: 600 },
      ],
      containing_tags: ["v1.0"],
    },
    compare_base: null,
    highlight_shas: [],
    highlight_branch_ids: [],
    highlight_edge_ids: [],
    ...over,
  };
}

describe("buildStory", () => {
  it("tells a merged branch's history in order", () => {
    const story = buildStory(review());
    expect(story.map((e) => e.title)).toEqual([
      "Taken from main",
      "2 commits by Ada and Bob",
      "fix taken from it",
      "fix merged in",
      "1 commit by Ada",
      "Merged into main",
      "Reached release",
      "Released in v1.0",
    ]);
    expect(story.find((e) => e.kind === "merged-in")?.sha).toBe("m1");
  });

  it("ends an unmerged branch as open, and a trunk starts the history", () => {
    const story = buildStory(
      review({
        status: "Active",
        taken_from: null,
        merged_into: [],
        merged_in: [],
        children: [],
        destination: { is_merged: false, direct_target: null, downstream_reach: [], containing_tags: [] },
      }),
    );
    expect(story[0].kind).toBe("root");
    expect(story[story.length - 1].kind).toBe("open");
  });

  it("calls a merge from the parent a sync", () => {
    const story = buildStory(
      review({ merged_in: [link("in", "main", "m1", "x1", 300, { merge_type: "SyncBackMerge" })] }),
    );
    expect(story.map((e) => e.title)).toContain("Synced with main");
  });
});

describe("helpers", () => {
  it("lists names", () => {
    expect(listNames(["Ada"])).toBe("Ada");
    expect(listNames(["Ada", "Bob", "Ada"])).toBe("Ada and Bob");
    expect(listNames(["Ada", "Bob", "Cy", "Di"])).toBe("Ada, Bob and 2 others");
  });

  it("describes spans", () => {
    expect(describeSpan(100, 100)).toBe("a single day");
    expect(describeSpan(0, 86400 * 3)).toBe("a single day");
    expect(describeSpan(1, 1 + 86400 * 3)).toBe("3 days");
    expect(describeSpan(1, 1 + 86400 * 90)).toBe("3 months");
  });
});
