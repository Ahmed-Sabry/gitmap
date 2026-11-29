import { Copy, Crosshair, ScanSearch, X } from "lucide-react";
import { useEffect, useMemo, type ReactNode } from "react";
import { useGitMapStore } from "../store/useGitMapStore";
import type { BranchContainer, BranchReview, BranchStatus, LineageInfo } from "../types/gitmap";
import { forwardMergesIn, plural, syncsIn } from "./branchStory";
import { formatDate, formatRange, LineageRail } from "./LineageRail";
import { IconButton } from "./ui/IconButton";
import { Kbd } from "./ui/Kbd";
import { StatusBadge } from "./ui/StatusBadge";
import { buttonClass, cx, FOCUS_RING } from "./ui/styles";

export const SECTION_LABEL =
  "font-mono text-[9.5px] font-medium tracking-[0.12em] text-ink-muted uppercase";

/** How the lane is known: its ref, a reconstruction, the trunk… */
export function kindLabel(branch: Pick<BranchReview, "kind" | "name_source">): string {
  switch (branch.kind) {
    case "Trunk":
      return "Trunk lane";
    case "Ghost":
      return branch.name_source === "Fallback"
        ? "Reconstructed · name unknown"
        : "Reconstructed from merge history";
    case "Detached":
      return "Detached HEAD work";
    default:
      return "Live branch";
  }
}

/** The branch's rail in the lineage rail's own vocabulary: taken from → this branch → merged into. */
export function railLineage(review: BranchReview): LineageInfo {
  return {
    commit_sha: review.tip_sha,
    taken_from: review.taken_from,
    created_in: {
      branch_id: review.branch_id,
      branch_name: review.branch_name,
      status: review.status,
      kind: review.kind,
      commit_index: review.total_commits,
      total_commits_in_branch: review.total_commits,
    },
    merged_into: review.destination,
    highlight_shas: review.highlight_shas,
    highlight_branch_ids: review.highlight_branch_ids,
    highlight_edge_ids: review.highlight_edge_ids,
  };
}

/** One lane related to the branch: its name selects it; the SHA locates the commit involved. */
export function RelatedRow({
  name,
  status,
  sha,
  shortSha,
  ts,
  note,
  onSelectBranch,
  selectVerb = "Select",
  onLocate,
}: {
  name: string;
  status?: BranchStatus;
  sha: string;
  shortSha: string;
  ts: number;
  note?: string;
  onSelectBranch?: () => void;
  /** What clicking the name does to that branch, for its tooltip. */
  selectVerb?: string;
  onLocate: (sha: string) => void;
}) {
  return (
    <li className="flex min-h-7 items-center gap-2 text-[11px]">
      {status && <span aria-hidden className={cx("h-2 w-2 shrink-0 rounded-full", DOT[status])} />}
      <span className="min-w-0 flex-1">
        {onSelectBranch ? (
          <button
            type="button"
            onClick={onSelectBranch}
            title={`${selectVerb} ${name}`}
            className={cx(
              "max-w-full truncate rounded-[3px] text-left text-ink underline-offset-2 hover:underline",
              FOCUS_RING,
            )}
          >
            {name}
          </button>
        ) : (
          <span className="block truncate text-ink">{name}</span>
        )}
        <span className="block truncate text-[10.5px] text-ink-muted tabular-nums">
          <span className="font-mono">{shortSha}</span> · {formatDate(ts)}
          {note && <> · {note}</>}
        </span>
      </span>
      <IconButton label={`Locate ${shortSha} on the map`} size="sm" onClick={() => onLocate(sha)}>
        <Crosshair />
      </IconButton>
    </li>
  );
}

export const DOT: Record<BranchStatus, string> = {
  Trunk: "bg-signal-trunk",
  Active: "bg-signal-active",
  Merged: "bg-signal-merged",
  MergedAndDeleted: "border border-dashed border-signal-merged",
  Pulled: "bg-signal-pulled",
  Stale: "bg-signal-stale",
};

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0 rounded-[5px] border border-hairline bg-canvas px-2 py-1.5">
      <div className="text-[13px] leading-tight font-semibold text-ink tabular-nums">{value}</div>
      <div className="truncate text-[10px] text-ink-muted">{label}</div>
    </div>
  );
}

function Related({
  title,
  total,
  children,
}: {
  title: string;
  total: number;
  children: ReactNode;
}) {
  if (total === 0) return null;
  return (
    <section aria-label={title} className="px-4 pt-3">
      <h3 className={cx(SECTION_LABEL, "mb-1")}>
        {title} <span className="tabular-nums">{total.toLocaleString()}</span>
      </h3>
      <ul>{children}</ul>
    </section>
  );
}

const SHOW = 4;

/**
 * The inspector for a branch selected as a whole: who worked on it and when, where it was
 * taken from and where it went, what was merged into it and taken from it, its latest commits,
 * and the way into the full Branch Review.
 */
export function BranchPanel({ branch }: { branch: BranchContainer }) {
  const review = useGitMapStore((s) => s.branchReviews[branch.id] ?? null);
  const graph = useGitMapStore((s) => s.graph);
  const loadBranchReview = useGitMapStore((s) => s.loadBranchReview);
  const focusOnCommit = useGitMapStore((s) => s.focusOnCommit);
  const selectBranch = useGitMapStore((s) => s.selectBranch);
  const selectCommit = useGitMapStore((s) => s.selectCommit);
  const openBranchReview = useGitMapStore((s) => s.openBranchReview);
  const copy = useGitMapStore((s) => s.copy);

  useEffect(() => {
    void loadBranchReview(branch.id);
  }, [branch.id, loadBranchReview]);

  const statusById = useMemo(
    () => new Map((graph?.branches ?? []).map((b) => [b.id, b.status])),
    [graph],
  );
  const locate = (sha: string) => void focusOnCommit(sha);
  const select = (id: string) => () => void selectBranch(id, { fit: true });

  const mergesIn = review ? forwardMergesIn(review) : [];
  const syncs = review ? syncsIn(review) : [];
  const mergesOut = review?.merged_into.filter((l) => l.merge_type !== "SyncBackMerge") ?? [];
  const latest = review ? review.commits.slice(-5).reverse() : [];

  return (
    <div className="flex h-full w-88 flex-col" data-testid="branch-panel">
      <header className="flex shrink-0 items-start gap-2 border-b border-hairline px-4 pt-3 pb-3">
        <div className="min-w-0 flex-1">
          <span className={SECTION_LABEL}>Branch</span>
          <h2 className="mt-1.5 text-[13.5px] leading-snug font-semibold break-all text-ink">
            {branch.display_name}
          </h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
            <StatusBadge status={branch.status} />
            <span>{kindLabel(review ?? { kind: branch.kind, name_source: branch.name_source })}</span>
            {branch.pr_number != null && <span className="font-mono">PR #{branch.pr_number}</span>}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <IconButton
            label="Copy branch name"
            size="sm"
            onClick={() => void copy(branch.display_name, "branch name")}
          >
            <Copy />
          </IconButton>
          <Kbd>Esc</Kbd>
          <IconButton label="Close branch inspector" size="sm" onClick={() => void selectCommit(null)}>
            <X />
          </IconButton>
        </div>
      </header>

      <div aria-busy={!review} className="min-h-0 flex-1 overflow-y-auto pb-4">
        <div className="px-4 pt-3">
          <button
            type="button"
            onClick={() => openBranchReview(branch.id)}
            className={cx(buttonClass("primary"), "w-full justify-between")}
          >
            <span className="inline-flex items-center gap-1.5">
              <ScanSearch className="h-3.5 w-3.5" />
              Review branch
            </span>
            <kbd className="font-mono text-[10px] opacity-70">R</kbd>
          </button>
        </div>

        {!review ? (
          <p className="px-4 pt-4 text-[11px] text-ink-muted">Reading the branch…</p>
        ) : (
          <>
            <div className="grid grid-cols-4 gap-1.5 px-4 pt-3" aria-label="Branch at a glance" role="group">
              <Stat label="commits" value={review.total_commits.toLocaleString()} />
              <Stat label={review.authors.length === 1 ? "author" : "authors"} value={review.authors.length} />
              <Stat
                label="merged in"
                value={`${mergesIn.length.toLocaleString()}${review.merged_in_total > review.merged_in.length ? "+" : ""}`}
              />
              <Stat label="taken from it" value={review.children_total} />
            </div>
            <p className="px-4 pt-2 text-[11px] text-ink-secondary tabular-nums">
              {formatRange(review.first_ts, review.last_ts)}
              {review.authors.length > 0 && (
                <>
                  {" "}
                  · mostly {review.authors[0].name}
                </>
              )}
            </p>

            <section className="px-4 pt-4">
              <LineageRail
                lineage={railLineage(review)}
                statusOf={(id) => statusById.get(id)}
                onLocate={locate}
                branch={{ totalCommits: review.total_commits, firstTs: review.first_ts, lastTs: review.last_ts }}
              />
            </section>

            {mergesOut.length > 1 && (
              <Related title="Merged into" total={mergesOut.length}>
                {mergesOut.slice(-SHOW).reverse().map((l) => (
                  <RelatedRow
                    key={l.edge_id}
                    name={l.branch_name}
                    status={l.branch_status}
                    sha={l.merge_commit_sha}
                    shortSha={l.merge_commit_short_sha}
                    ts={l.merge_timestamp}
                    onSelectBranch={select(l.branch_id)}
                    onLocate={locate}
                  />
                ))}
              </Related>
            )}
            <Related title="Merged into this branch" total={mergesIn.length}>
              {mergesIn.slice(-SHOW).reverse().map((l) => (
                <RelatedRow
                  key={l.edge_id}
                  name={l.branch_name}
                  status={l.branch_status}
                  sha={l.merge_commit_sha}
                  shortSha={l.merge_commit_short_sha}
                  ts={l.merge_timestamp}
                  note={l.merge_type === "SquashInferred" ? "squash" : undefined}
                  onSelectBranch={select(l.branch_id)}
                  onLocate={locate}
                />
              ))}
            </Related>
            <Related title={`Synced from ${syncs[0]?.branch_name ?? "parent"}`} total={syncs.length}>
              {syncs.slice(-2).reverse().map((l) => (
                <RelatedRow
                  key={l.edge_id}
                  name={`${l.branch_name} → ${branch.display_name}`}
                  sha={l.merge_commit_sha}
                  shortSha={l.merge_commit_short_sha}
                  ts={l.merge_timestamp}
                  onLocate={locate}
                />
              ))}
            </Related>
            <Related title="Taken from this branch" total={review.children_total}>
              {review.children.slice(-SHOW).reverse().map((c) => (
                <RelatedRow
                  key={c.branch_id}
                  name={c.branch_name}
                  status={c.status}
                  sha={c.fork_commit_sha}
                  shortSha={c.fork_commit_short_sha}
                  ts={c.fork_timestamp}
                  note={c.merged_back ? "merged back" : plural(c.commit_count, "commit")}
                  onSelectBranch={select(c.branch_id)}
                  onLocate={locate}
                />
              ))}
            </Related>

            <section aria-label="Latest commits" className="px-4 pt-3">
              <h3 className={cx(SECTION_LABEL, "mb-1")}>Latest commits</h3>
              <ul>
                {latest.map((c) => (
                  <li key={c.sha}>
                    <button
                      type="button"
                      onClick={() => void focusOnCommit(c.sha)}
                      className={cx(
                        "-mx-1.5 flex w-[calc(100%+12px)] items-baseline gap-2 rounded-[4px] px-1.5 py-1 text-left text-[11px] hover:bg-hover",
                        FOCUS_RING,
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate text-ink">{c.summary}</span>
                      <span className="shrink-0 font-mono text-[10px] text-ink-muted">{c.short_sha}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {review.total_commits > latest.length && (
                <button
                  type="button"
                  onClick={() => openBranchReview(branch.id)}
                  className={cx(buttonClass("ghost"), "mt-1 -ml-2.5")}
                >
                  All {plural(review.total_commits, "commit")} in the review →
                </button>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
