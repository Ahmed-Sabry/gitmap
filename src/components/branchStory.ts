import type { BranchLink, BranchReview, BranchStatus, MergeType, ReviewCommit } from "../types/gitmap";

/** One plain-language step in a branch's history, oldest first. */
export interface StoryEvent {
  key: string;
  kind:
    | "forked"
    | "root"
    | "commits"
    | "merged-in"
    | "synced"
    | "pulled"
    | "child"
    | "merged-out"
    | "reached"
    | "tags"
    | "open";
  ts: number;
  title: string;
  detail?: string;
  /** The commit this step is about (Locate / open it). */
  sha?: string;
  /** The other lane involved, if any. */
  branchId?: string;
  status?: BranchStatus;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

/** "Ada", "Ada and Bob", "Ada, Bob and 2 others". */
export function listNames(names: string[], max = 2): string {
  const unique = [...new Set(names)];
  if (unique.length <= 1) return unique[0] ?? "";
  if (unique.length <= max) return `${unique.slice(0, -1).join(", ")} and ${unique[unique.length - 1]}`;
  const rest = unique.length - max;
  return `${unique.slice(0, max).join(", ")} and ${plural(rest, "other")}`;
}

export function mergeTypeLabel(type: MergeType): string {
  switch (type) {
    case "SyncBackMerge":
      return "Sync";
    case "SquashInferred":
      return "Squash";
    default:
      return "Merge";
  }
}

/** Is this commit a merge that brought another lane (or the lane's own remote work) in? */
export function isMergeCommit(c: ReviewCommit): boolean {
  return c.parent_count > 1;
}

function inEvent(link: BranchLink): StoryEvent {
  const sync = link.merge_type === "SyncBackMerge";
  return {
    key: `in:${link.edge_id}`,
    kind: sync ? "synced" : "merged-in",
    ts: link.merge_timestamp,
    title: sync ? `Synced with ${link.branch_name}` : `${link.branch_name} merged in`,
    detail: `${link.merge_commit_short_sha}${link.merger ? ` · by ${link.merger}` : ""}`,
    sha: link.merge_commit_sha,
    branchId: link.branch_id,
    status: link.branch_status,
  };
}

function outEvent(link: BranchLink): StoryEvent {
  const sync = link.merge_type === "SyncBackMerge";
  const squash = link.merge_type === "SquashInferred";
  return {
    key: `out:${link.edge_id}`,
    kind: "merged-out",
    ts: link.merge_timestamp,
    title: sync
      ? `Synced into ${link.branch_name}`
      : squash
        ? `Squash-merged into ${link.branch_name}`
        : `Merged into ${link.branch_name}`,
    detail: `${link.merge_commit_short_sha}${link.merger ? ` · by ${link.merger}` : ""}`,
    sha: link.merge_commit_sha,
    branchId: link.branch_id,
    status: link.branch_status,
  };
}

/**
 * The branch's history as a short, chronological story: where it was taken from, runs of
 * its own commits, what was merged into it, what was taken from it, where it was merged, which
 * lanes it later reached and which tags contain it.
 */
export function buildStory(review: BranchReview): StoryEvent[] {
  const commits = review.commits;
  const indexOf = new Map(commits.map((c, i) => [c.sha, i]));
  const mergedInBySha = new Map(review.merged_in.map((l) => [l.merge_commit_sha, l]));

  // Steps that happen right after a given commit of the branch.
  const after = new Map<number, StoryEvent[]>();
  const before: StoryEvent[] = [];
  const end: StoryEvent[] = [];
  const anchor = (sha: string, ev: StoryEvent) => {
    const i = indexOf.get(sha);
    if (i === undefined) {
      // Outside the commits listed (a very long lane): before or after them by time.
      (commits.length > 0 && ev.ts < commits[0].timestamp ? before : end).push(ev);
      return;
    }
    const list = after.get(i) ?? [];
    list.push(ev);
    after.set(i, list);
  };

  for (const child of review.children) {
    anchor(child.fork_commit_sha, {
      key: `child:${child.branch_id}`,
      kind: "child",
      ts: child.fork_timestamp,
      title: `${child.branch_name} taken from it`,
      detail: `at ${child.fork_commit_short_sha} · ${plural(child.commit_count, "commit")}${child.merged_back ? " · merged back" : ""}`,
      sha: child.fork_commit_sha,
      branchId: child.branch_id,
      status: child.status,
    });
  }
  for (const link of review.merged_into) anchor(link.source_tip_sha, outEvent(link));

  const story: StoryEvent[] = [];
  const origin = review.taken_from;
  if (origin) {
    story.push({
      key: "forked",
      kind: "forked",
      ts: origin.base_commit_timestamp,
      title: `Taken from ${origin.branch_name}`,
      detail: `at ${origin.base_commit_short_sha} · ${origin.base_commit_summary}`,
      sha: origin.base_commit_sha,
      branchId: origin.branch_id,
    });
  } else {
    story.push({
      key: "root",
      kind: "root",
      ts: review.first_ts,
      title: "Starts the history",
      detail: "No lane it was taken from",
    });
  }
  story.push(...before.sort((a, b) => a.ts - b.ts));

  let run: ReviewCommit[] = [];
  const flush = () => {
    if (run.length === 0) return;
    const first = run[0];
    const last = run[run.length - 1];
    story.push({
      key: `run:${first.sha}`,
      kind: "commits",
      ts: first.timestamp,
      title: `${plural(run.length, "commit")} by ${listNames(run.map((c) => c.author))}`,
      detail: run.length === 1 ? first.summary : `${first.summary} … ${last.summary}`,
      sha: first.sha,
    });
    run = [];
  };

  commits.forEach((c, i) => {
    if (isMergeCommit(c)) {
      flush();
      const link = mergedInBySha.get(c.sha);
      story.push(
        link
          ? inEvent(link)
          : {
              key: `pull:${c.sha}`,
              kind: "pulled",
              ts: c.timestamp,
              title: c.merged_branch_name ? `${c.merged_branch_name} merged in` : "Merge commit",
              detail: `${c.short_sha} · ${c.summary}`,
              sha: c.sha,
            },
      );
    } else {
      run.push(c);
    }
    const next = after.get(i);
    if (next) {
      flush();
      story.push(...next.sort((a, b) => a.ts - b.ts));
    }
  });
  flush();
  story.push(...end.sort((a, b) => a.ts - b.ts));

  const dest = review.destination;
  const targets = new Set(review.merged_into.map((l) => l.branch_id));
  for (const reach of dest.downstream_reach) {
    if (targets.has(reach.branch_id)) continue;
    story.push({
      key: `reach:${reach.branch_id}`,
      kind: "reached",
      ts: reach.merge_timestamp,
      title: `Reached ${reach.branch_name}`,
      detail: `via ${reach.via_merge_short_sha}`,
      sha: reach.via_merge_sha,
      branchId: reach.branch_id,
    });
  }
  if (dest.containing_tags.length > 0) {
    const tags = dest.containing_tags;
    story.push({
      key: "tags",
      kind: "tags",
      ts: Number.MAX_SAFE_INTEGER,
      title: `Released in ${tags.slice(0, 3).join(", ")}${tags.length > 3 ? ` and ${plural(tags.length - 3, "more tag")}` : ""}`,
    });
  }
  const open = review.status === "Active" || review.status === "Stale";
  if (open && review.merged_into.every((l) => l.merge_type === "SyncBackMerge")) {
    story.push({
      key: "open",
      kind: "open",
      ts: review.last_ts,
      title: review.status === "Stale" ? "Open, but quiet for a while" : "Open — not merged yet",
      detail: "Last commit",
    });
  }
  return story;
}

/** Whole days between two unix times, at least 1 when they differ. */
export function spanDays(fromSec: number, toSec: number): number {
  if (!fromSec || !toSec || toSec <= fromSec) return 0;
  return Math.max(1, Math.round((toSec - fromSec) / 86400));
}

export function describeSpan(fromSec: number, toSec: number): string {
  const d = spanDays(fromSec, toSec);
  if (d === 0) return "a single day";
  if (d < 60) return plural(d, "day");
  if (d < 730) return plural(Math.round(d / 30), "month");
  return plural(Math.round(d / 365), "year");
}

/** Merges into the branch that brought other lanes in (not syncs from its parent). */
export function forwardMergesIn(review: BranchReview): BranchLink[] {
  return review.merged_in.filter((l) => l.merge_type !== "SyncBackMerge");
}

export function syncsIn(review: BranchReview): BranchLink[] {
  return review.merged_in.filter((l) => l.merge_type === "SyncBackMerge");
}
