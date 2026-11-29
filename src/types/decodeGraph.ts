import type {
  BranchContainer,
  CommitNode,
  GraphPayload,
  MergeEdge,
  WireGraphPayload,
} from "./gitmap";

/**
 * Expands the index-based graph wire format into the SHA-keyed view used by the UI.
 *
 * Strings are shared, not copied: every `sha` / branch `id` below is a reference to the
 * single string that arrived in the payload, so the decoded view costs pointers, not text.
 */
export function decodeGraph(wire: WireGraphPayload): GraphPayload {
  const sha = (i: number): string => wire.commits[i].sha;
  const branchId = (i: number): string => wire.branches[i].id;

  const edges: MergeEdge[] = wire.edges.map((e) => ({
    id: e.id,
    from_branch_id: branchId(e.from_branch),
    to_branch_id: branchId(e.to_branch),
    source_tip_sha: sha(e.source_tip),
    merge_commit_sha: sha(e.merge_commit),
    merge_type: e.merge_type,
    is_inferred: e.is_inferred,
  }));

  const edgesFrom: MergeEdge[][] = wire.branches.map(() => []);
  wire.edges.forEach((e, i) => edgesFrom[e.from_branch].push(edges[i]));

  const branches: BranchContainer[] = wire.branches.map((b, i) => ({
    id: b.id,
    display_name: b.display_name,
    kind: b.kind,
    status: b.status,
    name_source: b.name_source,
    refs: b.refs ?? [],
    pr_number: b.pr_number ?? null,
    parent_branch_id: b.parent_branch_id ?? null,
    fork_commit_sha: b.fork_commit_sha ?? null,
    tip_commit_sha: b.tip_commit_sha,
    direct_merge_commit_sha: b.direct_merge_commit_sha ?? null,
    target_branch_id: b.target_branch_id ?? null,
    commit_shas: b.commits.map(sha),
    merge_edges: edgesFrom[i],
    swimlane_row: b.swimlane_row,
    start_col: b.start_col,
    end_col: b.end_col,
    first_ts: b.first_ts,
    last_ts: b.last_ts,
  }));

  const commits: CommitNode[] = wire.commits.map((c) => {
    const author = wire.authors[c.author];
    const branch = wire.branches[c.branch];
    return {
      sha: c.sha,
      short_sha: c.sha.slice(0, 7),
      author: author.name,
      author_initials: author.initials,
      timestamp: c.timestamp,
      committer_timestamp: c.committer_timestamp,
      summary: c.summary,
      parent_shas: (c.parents ?? []).map(sha),
      owning_branch_id: branch.id,
      index_in_branch: c.index_in_branch,
      merge_type: c.merge_type ?? "None",
      column: c.column,
      swimlane_row: branch.swimlane_row,
      is_merge: c.is_merge ?? false,
      rebased_hint: c.rebased_hint ?? false,
      tags: c.tags ?? [],
      refs: c.refs ?? [],
      pr_number: c.pr_number ?? null,
    };
  });

  return {
    repo_id: wire.repo_id,
    repo_path: wire.repo_path,
    repo_name: wire.repo_name,
    branches,
    commits,
    edges,
    total_commits: wire.total_commits,
    window_commits: wire.window_commits,
    min_ts: wire.min_ts,
    max_ts: wire.max_ts,
    max_col: wire.max_col,
    max_row: wire.max_row,
  };
}
