import {
  ArrowLeft,
  Crosshair,
  GitBranch,
  GitCommitHorizontal,
  GitFork,
  GitMerge,
  Map as MapIcon,
  Tag,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useGitMapStore } from "../store/useGitMapStore";
import type { BranchReview as Review, ChangedFile, CommitDetails, FileDiff } from "../types/gitmap";
import { BranchStrip } from "./BranchStrip";
import { buildStory, describeSpan, forwardMergesIn, isMergeCommit, mergeTypeLabel, plural, syncsIn, type StoryEvent } from "./branchStory";
import { kindLabel, railLineage, RelatedRow, SECTION_LABEL } from "./BranchPanel";
import { FileRow } from "./FileDiffs";
import { formatDate, formatRange, LineageRail } from "./LineageRail";
import { MessageBody } from "./LineageSpotlight";
import { IconButton } from "./ui/IconButton";
import { Kbd } from "./ui/Kbd";
import { StatusBadge } from "./ui/StatusBadge";
import { buttonClass, cx, FIELD, FOCUS_RING } from "./ui/styles";

type TabId = "overview" | "commits" | "changes";

const TABS: { id: TabId; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "commits", label: "Commits" },
  { id: "changes", label: "Changes" },
];

/**
 * Branch Review: a focused workspace for one branch over the map area. Its Overview tells the
 * branch's story (where it came from, what came in, what left, where it went); Commits lists
 * every commit with its message and diffs; Changes shows what the branch itself changed,
 * compared with its merge base. Esc or "Back to map" returns to the branch on the map.
 */
export function BranchReviewView() {
  const branchId = useGitMapStore((s) => s.reviewBranchId);
  const review = useGitMapStore((s) => (s.reviewBranchId ? (s.branchReviews[s.reviewBranchId] ?? null) : null));
  const branch = useGitMapStore((s) => s.graph?.branches.find((b) => b.id === s.reviewBranchId) ?? null);
  const close = useGitMapStore((s) => s.closeBranchReview);
  const selectBranch = useGitMapStore((s) => s.selectBranch);
  const [tab, setTab] = useState<TabId>("overview");
  const [commitSha, setCommitSha] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<Element | null>(null);

  // A different branch starts on its overview.
  useEffect(() => {
    setTab("overview");
    setCommitSha(null);
  }, [branchId]);

  useEffect(() => {
    if (!branchId) return;
    returnFocus.current ??= document.activeElement;
    dialogRef.current?.focus({ preventScroll: true });
  }, [branchId]);

  const closeReview = useCallback(() => {
    close();
    const back = returnFocus.current;
    returnFocus.current = null;
    if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
    else document.querySelector<HTMLElement>('canvas[aria-roledescription="branch map"]')?.focus({ preventScroll: true });
  }, [close]);

  if (!branchId || !branch) return null;

  const showOnMap = () => {
    closeReview();
    void selectBranch(branchId, { fit: true });
  };
  const openCommit = (sha: string) => {
    setCommitSha(sha);
    setTab("commits");
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    const t = e.target as HTMLElement;
    // Escape in a filter field clears it first (the field handles that itself).
    if (t instanceof HTMLInputElement && t.value) return;
    e.preventDefault();
    e.stopPropagation();
    closeReview();
  };

  const counts: Record<TabId, number | null> = {
    overview: null,
    commits: review?.total_commits ?? null,
    changes: null,
  };

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="branch-review-title"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      data-testid="branch-review"
      className="absolute inset-0 z-30 flex flex-col bg-canvas outline-none"
    >
      <header className="shrink-0 border-b border-hairline bg-surface">
        <div className="flex items-center gap-3 px-4 pt-2.5 pb-2">
          <button type="button" onClick={closeReview} className={buttonClass("ghost")}>
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to map
          </button>
          <span aria-hidden className="h-4 w-px bg-hairline-strong" />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-2">
              <span className={SECTION_LABEL}>Branch review</span>
            </div>
            <div className="flex min-w-0 items-center gap-2">
              <h2 id="branch-review-title" className="truncate text-[15px] font-semibold text-ink" title={branch.display_name}>
                {branch.display_name}
              </h2>
              <StatusBadge status={branch.status} />
              <span className="hidden truncate text-[11px] text-ink-muted sm:inline">
                {kindLabel(review ?? { kind: branch.kind, name_source: branch.name_source })}
                {branch.pr_number != null && <> · PR #{branch.pr_number}</>}
              </span>
            </div>
          </div>
          <button type="button" onClick={showOnMap} className={buttonClass("secondary")}>
            <MapIcon className="h-3.5 w-3.5" />
            Show on map
          </button>
          <Kbd>Esc</Kbd>
        </div>
        <Tabs tab={tab} onChange={setTab} counts={counts} />
      </header>

      <div className="min-h-0 flex-1 overflow-hidden">
        {!review ? (
          <p className="p-6 text-[12px] text-ink-muted">Reading the branch…</p>
        ) : (
          <>
            <div role="tabpanel" id="review-panel-overview" aria-labelledby="review-tab-overview" hidden={tab !== "overview"} className="h-full overflow-y-auto">
              {tab === "overview" && <Overview review={review} onOpenCommit={openCommit} onClose={closeReview} />}
            </div>
            <div role="tabpanel" id="review-panel-commits" aria-labelledby="review-tab-commits" hidden={tab !== "commits"} className="h-full">
              {tab === "commits" && (
                <CommitsTab review={review} selectedSha={commitSha} onSelect={setCommitSha} onClose={closeReview} />
              )}
            </div>
            <div role="tabpanel" id="review-panel-changes" aria-labelledby="review-tab-changes" hidden={tab !== "changes"} className="h-full overflow-y-auto">
              {tab === "changes" && <ChangesTab review={review} onShowCommits={() => setTab("commits")} />}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Tabs({ tab, onChange, counts }: { tab: TabId; onChange: (t: TabId) => void; counts: Record<TabId, number | null> }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = TABS.findIndex((t) => t.id === tab);
    const next =
      e.key === "ArrowRight" ? (i + 1) % TABS.length
      : e.key === "ArrowLeft" ? (i - 1 + TABS.length) % TABS.length
      : e.key === "Home" ? 0
      : e.key === "End" ? TABS.length - 1
      : -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(TABS[next].id);
    refs.current[next]?.focus();
  };
  return (
    <div role="tablist" aria-label="Branch review" onKeyDown={onKeyDown} className="flex gap-1 px-4">
      {TABS.map((t, i) => {
        const selected = t.id === tab;
        return (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`review-tab-${t.id}`}
            aria-selected={selected}
            aria-controls={`review-panel-${t.id}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(t.id)}
            className={cx(
              "relative -mb-px inline-flex h-8 items-center gap-1.5 border-b-2 px-2.5 text-[12px] transition-colors",
              selected ? "border-accent font-medium text-ink" : "border-transparent text-ink-secondary hover:text-ink",
              FOCUS_RING,
            )}
          >
            {t.label}
            {counts[t.id] != null && (
              <span className="rounded-[3px] bg-hover px-1 font-mono text-[10px] text-ink-muted tabular-nums">
                {counts[t.id]!.toLocaleString()}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

// ---- Overview ------------------------------------------------------------------------

function Tile({ icon, label, value, note }: { icon: ReactNode; label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="min-w-0 rounded-[6px] border border-hairline bg-surface px-3 py-2.5">
      <div className="flex items-center gap-1.5 text-[10.5px] text-ink-muted [&_svg]:h-3 [&_svg]:w-3">
        {icon}
        {label}
      </div>
      <div className="mt-1 text-[18px] leading-tight font-semibold text-ink tabular-nums">{value}</div>
      {note && <div className="mt-0.5 truncate text-[10.5px] text-ink-muted">{note}</div>}
    </div>
  );
}

function Panel({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={cx("rounded-[6px] border border-hairline bg-surface px-4 py-3", className)}>
      <h3 className={cx(SECTION_LABEL, "mb-2")}>{title}</h3>
      {children}
    </section>
  );
}

const STORY_GLYPH: Record<StoryEvent["kind"], ReactNode> = {
  forked: <GitFork />,
  root: <GitCommitHorizontal />,
  commits: <GitCommitHorizontal />,
  "merged-in": <GitMerge />,
  synced: <GitMerge />,
  pulled: <GitMerge />,
  child: <GitBranch />,
  "merged-out": <GitMerge />,
  reached: <GitMerge />,
  tags: <Tag />,
  open: <GitBranch />,
};

function Overview({ review, onOpenCommit, onClose }: { review: Review; onOpenCommit: (sha: string) => void; onClose: () => void }) {
  const graph = useGitMapStore((s) => s.graph);
  const focusOnCommit = useGitMapStore((s) => s.focusOnCommit);
  const openBranchReview = useGitMapStore((s) => s.openBranchReview);
  const statusById = useMemo(() => new Map((graph?.branches ?? []).map((b) => [b.id, b.status])), [graph]);
  const statusOf = useCallback((id: string) => statusById.get(id), [statusById]);
  const story = useMemo(() => buildStory(review), [review]);
  const own = useMemo(() => new Set(review.commits.map((c) => c.sha)), [review]);

  const locate = (sha: string) => {
    onClose();
    void focusOnCommit(sha);
  };
  const reviewOther = (id: string) => (graph?.branches.some((b) => b.id === id) ? () => openBranchReview(id) : undefined);

  const mergesIn = forwardMergesIn(review);
  const syncs = syncsIn(review);
  const mergesOut = review.merged_into.filter((l) => l.merge_type !== "SyncBackMerge");
  const ownCommits = review.commits.filter((c) => !isMergeCommit(c)).length;

  return (
    <div className="mx-auto flex max-w-[1180px] flex-col gap-4 px-5 py-5">
      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-6">
        <Tile icon={<GitCommitHorizontal />} label="Commits" value={review.total_commits.toLocaleString()} note={`${ownCommits.toLocaleString()} own · ${(review.commits.length - ownCommits).toLocaleString()} merges`} />
        <Tile icon={<Users />} label="Authors" value={review.authors.length} note={review.authors[0] && `mostly ${review.authors[0].name}`} />
        <Tile icon={<GitCommitHorizontal />} label="Active for" value={describeSpan(review.first_ts, review.last_ts)} note={formatRange(review.first_ts, review.last_ts)} />
        <Tile icon={<GitMerge />} label="Merged in" value={mergesIn.length.toLocaleString()} note={syncs.length > 0 ? `+ ${plural(syncs.length, "sync")}` : "other branches"} />
        <Tile icon={<GitMerge />} label="Merged into" value={mergesOut.length.toLocaleString()} note={mergesOut.length > 0 ? mergesOut[mergesOut.length - 1].branch_name : "not merged"} />
        <Tile icon={<GitFork />} label="Taken from it" value={review.children_total.toLocaleString()} note="branches" />
      </div>

      <Panel title="Branch at a glance">
        <BranchStrip review={review} statusOf={statusOf} selectedSha={null} onSelectCommit={onOpenCommit} />
        <p className="mt-2 text-[10.5px] text-ink-muted">
          Lanes above: where it was taken from and merged into. Below: branches merged into it (↗) and taken from it (↘).
          Click a commit to open it.
        </p>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <Panel title="Story">
          <ol aria-label="Branch story" className="relative">
            {story.map((ev, i) => (
              <li key={ev.key} className="relative grid grid-cols-[22px_minmax(0,1fr)_auto] gap-x-2.5 pb-3 last:pb-0">
                {i < story.length - 1 && <span aria-hidden className="absolute top-5 bottom-0 left-[10.5px] w-px bg-hairline-strong" />}
                <span
                  aria-hidden
                  className={cx(
                    "relative mt-0.5 flex h-[22px] w-[22px] items-center justify-center rounded-full border bg-surface text-ink-secondary [&_svg]:h-3 [&_svg]:w-3",
                    ev.kind === "merged-out" || ev.kind === "reached" ? "border-signal-merged text-signal-merged" : "border-hairline-strong",
                  )}
                >
                  {STORY_GLYPH[ev.kind]}
                </span>
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-ink">
                    {ev.branchId && reviewOther(ev.branchId) && ev.branchId !== review.branch_id ? (
                      <StoryTitle ev={ev} onReview={reviewOther(ev.branchId)!} />
                    ) : (
                      ev.title
                    )}
                  </div>
                  {ev.detail && <div className="truncate text-[11px] text-ink-secondary" title={ev.detail}>{ev.detail}</div>}
                  {ev.kind !== "tags" && ev.ts > 0 && (
                    <div className="text-[10.5px] text-ink-muted tabular-nums">{formatDate(ev.ts)}</div>
                  )}
                </div>
                <div className="flex items-start gap-1">
                  {ev.sha && own.has(ev.sha) && (
                    <button type="button" onClick={() => onOpenCommit(ev.sha!)} className={cx(buttonClass("ghost"), "h-6 px-1.5 text-[10.5px]")}>
                      Open
                    </button>
                  )}
                  {ev.sha && (
                    <IconButton label={`Locate ${ev.title} on the map`} size="sm" onClick={() => locate(ev.sha!)}>
                      <Crosshair />
                    </IconButton>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </Panel>

        <div className="flex min-w-0 flex-col gap-4">
          <Panel title="Lineage">
            <LineageRail
              lineage={railLineage(review)}
              statusOf={statusOf}
              onLocate={locate}
              branch={{ totalCommits: review.total_commits, firstTs: review.first_ts, lastTs: review.last_ts }}
            />
          </Panel>
          <Connections review={review} onLocate={locate} reviewOther={reviewOther} />
          <Panel title="Authors">
            <ul aria-label="Authors" className="flex flex-col gap-1.5">
              {review.authors.slice(0, 12).map((a) => (
                <li key={a.name} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 text-[11.5px]">
                  <span className="truncate text-ink">{a.name}</span>
                  <span className="text-ink-muted tabular-nums">{plural(a.commits, "commit")}</span>
                  <span aria-hidden className="col-span-2 mt-0.5 h-[3px] overflow-hidden rounded-full bg-hairline">
                    <span className="block h-full rounded-full bg-ink-muted" style={{ width: `${(a.commits / Math.max(1, review.total_commits)) * 100}%` }} />
                  </span>
                </li>
              ))}
              {review.authors.length > 12 && (
                <li className="text-[11px] text-ink-muted">and {plural(review.authors.length - 12, "more author")}</li>
              )}
            </ul>
          </Panel>
        </div>
      </div>
    </div>
  );
}

function StoryTitle({ ev, onReview }: { ev: StoryEvent; onReview: () => void }) {
  return (
    <button
      type="button"
      onClick={onReview}
      title="Review that branch"
      className={cx("text-left underline-offset-2 hover:underline", FOCUS_RING)}
    >
      {ev.title}
    </button>
  );
}

function Connections({
  review,
  onLocate,
  reviewOther,
}: {
  review: Review;
  onLocate: (sha: string) => void;
  reviewOther: (id: string) => (() => void) | undefined;
}) {
  const mergesOut = review.merged_into.filter((l) => l.merge_type !== "SyncBackMerge");
  const syncsOut = review.merged_into.filter((l) => l.merge_type === "SyncBackMerge");
  const groups: { title: string; total: number; rows: ReactNode[] }[] = [
    {
      title: "Merged into",
      total: mergesOut.length,
      rows: [...mergesOut].reverse().map((l) => (
        <RelatedRow
          key={l.edge_id}
          name={l.branch_name}
          status={l.branch_status}
          sha={l.merge_commit_sha}
          shortSha={l.merge_commit_short_sha}
          ts={l.merge_timestamp}
          note={`${mergeTypeLabel(l.merge_type).toLowerCase()}${l.merger ? ` by ${l.merger}` : ""}`}
          onSelectBranch={reviewOther(l.branch_id)}
          selectVerb="Review"
          onLocate={onLocate}
        />
      )),
    },
    {
      title: "Merged into this branch",
      total: review.merged_in_total,
      rows: [...review.merged_in].reverse().map((l) => (
        <RelatedRow
          key={l.edge_id}
          name={l.branch_name}
          status={l.branch_status}
          sha={l.merge_commit_sha}
          shortSha={l.merge_commit_short_sha}
          ts={l.merge_timestamp}
          note={`${mergeTypeLabel(l.merge_type).toLowerCase()} · tip ${l.source_tip_short_sha}`}
          onSelectBranch={reviewOther(l.branch_id)}
          selectVerb="Review"
          onLocate={onLocate}
        />
      )),
    },
    {
      title: "Synced into (kept up to date with this branch)",
      total: syncsOut.length,
      rows: [...syncsOut].reverse().map((l) => (
        <RelatedRow
          key={l.edge_id}
          name={l.branch_name}
          status={l.branch_status}
          sha={l.merge_commit_sha}
          shortSha={l.merge_commit_short_sha}
          ts={l.merge_timestamp}
          note={l.merger ? `by ${l.merger}` : undefined}
          onSelectBranch={reviewOther(l.branch_id)}
          selectVerb="Review"
          onLocate={onLocate}
        />
      )),
    },
    {
      title: "Taken from this branch",
      total: review.children_total,
      rows: [...review.children].reverse().map((c) => (
        <RelatedRow
          key={c.branch_id}
          name={c.branch_name}
          status={c.status}
          sha={c.fork_commit_sha}
          shortSha={c.fork_commit_short_sha}
          ts={c.fork_timestamp}
          note={`${plural(c.commit_count, "commit")}${c.merged_back ? " · merged back" : ""}`}
          onSelectBranch={reviewOther(c.branch_id)}
          selectVerb="Review"
          onLocate={onLocate}
        />
      )),
    },
  ];
  return (
    <Panel title="Connections">
      <div className="flex flex-col gap-3">
        {groups.every((g) => g.total === 0) && <p className="text-[11px] text-ink-muted">No merges in or out, and no branches taken from it.</p>}
        {groups.filter((g) => g.total > 0).map((g) => (
          <ConnectionGroup key={g.title} title={g.title} total={g.total} rows={g.rows} />
        ))}
        {review.pulls > 0 && (
          <p className="text-[11px] text-ink-muted">
            Plus {plural(review.pulls, "pull")} of its own remote work (git pull merges).
          </p>
        )}
      </div>
    </Panel>
  );
}

function ConnectionGroup({ title, total, rows }: { title: string; total: number; rows: ReactNode[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, 6);
  return (
    <section aria-label={title}>
      <h4 className="mb-0.5 text-[11px] font-medium text-ink-secondary">
        {title} <span className="text-ink-muted tabular-nums">{total.toLocaleString()}</span>
      </h4>
      {total === 0 ? (
        <p className="text-[11px] text-ink-muted">None</p>
      ) : (
        <>
          <ul>{shown}</ul>
          {rows.length > shown.length && (
            <button type="button" onClick={() => setAll(true)} className={cx(buttonClass("ghost"), "-ml-2.5 h-6 text-[10.5px]")}>
              Show all {rows.length.toLocaleString()}
            </button>
          )}
          {total > rows.length && <p className="text-[10.5px] text-ink-muted">Newest {rows.length.toLocaleString()} listed.</p>}
        </>
      )}
    </section>
  );
}

// ---- Commits ---------------------------------------------------------------------------

function CommitsTab({
  review,
  selectedSha,
  onSelect,
  onClose,
}: {
  review: Review;
  selectedSha: string | null;
  onSelect: (sha: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const newestFirst = useMemo(() => [...review.commits].reverse(), [review]);
  const q = query.trim().toLowerCase();
  const list = q
    ? newestFirst.filter(
        (c) => c.summary.toLowerCase().includes(q) || c.author.toLowerCase().includes(q) || c.sha.startsWith(q),
      )
    : newestFirst;
  const current = selectedSha ?? newestFirst[0]?.sha ?? null;

  const move = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const i = list.findIndex((c) => c.sha === current);
    const next = list[Math.max(0, Math.min(list.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
    if (next) {
      onSelect(next.sha);
      document.getElementById(`review-commit-${next.sha}`)?.focus();
    }
  };

  return (
    <div className="grid h-full grid-cols-[minmax(280px,38%)_minmax(0,1fr)]">
      <div className="flex min-h-0 flex-col border-r border-hairline">
        <div className="shrink-0 border-b border-hairline p-3">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                e.preventDefault();
                e.stopPropagation();
                setQuery("");
              }
            }}
            aria-label="Filter commits"
            placeholder="Filter by message, author or SHA"
            className={cx(FIELD, "w-full")}
          />
          {review.total_commits > review.commits.length && (
            <p className="mt-1.5 text-[10.5px] text-ink-muted">
              Newest {review.commits.length.toLocaleString()} of {review.total_commits.toLocaleString()} commits.
            </p>
          )}
        </div>
        <ul aria-label="Commits" onKeyDown={move} className="min-h-0 flex-1 overflow-y-auto py-1">
          {list.map((c) => {
            const selected = c.sha === current;
            const merge = isMergeCommit(c);
            return (
              <li key={c.sha}>
                <button
                  id={`review-commit-${c.sha}`}
                  type="button"
                  aria-current={selected || undefined}
                  onClick={() => onSelect(c.sha)}
                  className={cx(
                    "relative flex w-full flex-col gap-0.5 px-3 py-1.5 text-left transition-colors",
                    selected ? "bg-accent/10" : "hover:bg-hover",
                    FOCUS_RING,
                  )}
                >
                  {selected && <span aria-hidden className="absolute inset-y-1 left-0 w-0.5 rounded-full bg-accent" />}
                  <span className="flex min-w-0 items-center gap-1.5">
                    {merge && (
                      <span className="shrink-0 rounded-[3px] border border-signal-merged/35 px-1 font-mono text-[9.5px] text-signal-merged">
                        {mergeTypeLabel(c.merge_type === "None" ? "ForwardMerge" : c.merge_type)}
                      </span>
                    )}
                    <span className={cx("truncate text-[12px]", merge ? "text-ink-secondary" : "text-ink")}>{c.summary}</span>
                  </span>
                  <span className="truncate text-[10.5px] text-ink-muted tabular-nums">
                    <span className="font-mono">{c.short_sha}</span> · {c.author} · {formatDate(c.timestamp)}
                    {c.merged_branch_name && <> · from {c.merged_branch_name}</>}
                  </span>
                </button>
              </li>
            );
          })}
          {list.length === 0 && <li className="px-3 py-2 text-[11px] text-ink-muted">No commits match “{query}”.</li>}
        </ul>
      </div>
      <div className="min-h-0 overflow-y-auto">
        {current ? <CommitDetail key={current} sha={current} onClose={onClose} /> : <p className="p-5 text-[12px] text-ink-muted">No commits.</p>}
      </div>
    </div>
  );
}

function CommitDetail({ sha, onClose }: { sha: string; onClose: () => void }) {
  const fetchCommit = useGitMapStore((s) => s.fetchCommit);
  const fetchFileDiff = useGitMapStore((s) => s.fetchFileDiff);
  const focusOnCommit = useGitMapStore((s) => s.focusOnCommit);
  const copy = useGitMapStore((s) => s.copy);
  const [data, setData] = useState<{ details: CommitDetails; files: ChangedFile[] } | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [diffs, setDiffs] = useState<Record<string, FileDiff>>({});

  useEffect(() => {
    let live = true;
    void fetchCommit(sha).then((d) => {
      if (live) setData(d);
    });
    return () => {
      live = false;
    };
  }, [sha, fetchCommit]);

  const toggle = (path: string) => {
    const next = !open[path];
    setOpen((p) => ({ ...p, [path]: next }));
    if (next && !diffs[path]) {
      void fetchFileDiff(sha, path).then((d) => d && setDiffs((p) => ({ ...p, [path]: d })));
    }
  };

  if (!data) return <p className="p-5 text-[12px] text-ink-muted">Loading commit…</p>;
  const { details, files } = data;
  const totals = files.reduce((a, f) => ({ add: a.add + f.additions, del: a.del + f.deletions }), { add: 0, del: 0 });

  return (
    <article aria-label={`Commit ${details.short_sha}`} className="pb-6">
      <header className="border-b border-hairline px-5 pt-4 pb-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void copy(details.sha, "SHA")}
            title="Copy the full SHA"
            className={cx("rounded-[4px] border border-accent/30 bg-accent/10 px-1.5 font-mono text-[10.5px] leading-4 text-accent hover:bg-accent/20", FOCUS_RING)}
          >
            {details.short_sha}
          </button>
          <span className="flex-1" />
          <button
            type="button"
            onClick={() => {
              onClose();
              void focusOnCommit(details.sha);
            }}
            className={buttonClass("ghost")}
          >
            <Crosshair className="h-3.5 w-3.5" />
            Show on map
          </button>
        </div>
        <h3 className="mt-2 text-[14px] leading-snug font-semibold text-ink">{details.summary}</h3>
        <div className="mt-1 text-[11px] text-ink-muted">
          <span className="text-ink-secondary">{details.author_name}</span> · {formatDate(details.author_time)}
          {details.parent_shas.length > 1 && <> · merge of {details.parent_shas.length} parents</>}
          {details.tags.length > 0 && <> · {details.tags.join(", ")}</>}
        </div>
        {details.body && (
          <div className="mt-3">
            <MessageBody body={details.body} />
          </div>
        )}
      </header>
      <section aria-label="Changed files" className="pt-3">
        <div className="mb-1.5 flex items-center justify-between px-5">
          <h4 className={SECTION_LABEL}>
            Changed files <span className="tabular-nums">{files.length}</span>
          </h4>
          <span className="font-mono text-[10px] tabular-nums">
            <span className="text-diff-add-ink">+{totals.add.toLocaleString()}</span>{" "}
            <span className="text-diff-del-ink">−{totals.del.toLocaleString()}</span>
          </span>
        </div>
        <ul>
          {files.map((f) => (
            <FileRow key={f.path} file={f} isOpen={!!open[f.path]} diff={diffs[f.path]} onToggle={() => toggle(f.path)} inset="page" />
          ))}
        </ul>
      </section>
    </article>
  );
}

// ---- Changes ---------------------------------------------------------------------------

function ChangesTab({ review, onShowCommits }: { review: Review; onShowCommits: () => void }) {
  const changes = useGitMapStore((s) => s.branchChanges[review.branch_id] ?? null);
  const diffs = useGitMapStore((s) => s.branchFileDiffs);
  const loadChanges = useGitMapStore((s) => s.loadBranchChanges);
  const loadDiff = useGitMapStore((s) => s.loadBranchFileDiff);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [query, setQuery] = useState("");

  useEffect(() => {
    void loadChanges(review.branch_id);
  }, [review.branch_id, loadChanges]);

  const base = review.compare_base;
  if (!base) {
    return (
      <div className="mx-auto max-w-[720px] px-5 py-8 text-[12px] text-ink-secondary">
        <p>
          <span className="font-medium text-ink">{review.branch_name}</span> starts the history: there is no branch it was taken
          from to compare it with, so its changes are its commits.
        </p>
        <button type="button" onClick={onShowCommits} className={cx(buttonClass("secondary"), "mt-3")}>
          Review its commits
        </button>
      </div>
    );
  }
  if (!changes) return <p className="p-6 text-[12px] text-ink-muted">Comparing the branch with its base…</p>;

  const q = query.trim().toLowerCase();
  const files = q ? changes.files.filter((f) => f.path.toLowerCase().includes(q)) : changes.files;
  const totals = changes.files.reduce((a, f) => ({ add: a.add + f.additions, del: a.del + f.deletions }), { add: 0, del: 0 });
  const toggle = (path: string) => {
    const next = !open[path];
    setOpen((p) => ({ ...p, [path]: next }));
    if (next) void loadDiff(review.branch_id, path);
  };
  const tip = review.commits[review.commits.length - 1];

  return (
    <div className="mx-auto max-w-[1180px] px-5 py-5">
      <div className="rounded-[6px] border border-hairline bg-surface px-4 py-3 text-[12px] text-ink-secondary">
        <p data-testid="compare-base">
          Everything <span className="font-medium text-ink">{review.branch_name}</span> changed, from{" "}
          {base.method === "merge-base" ? "its merge base with" : "where it was taken from"}{" "}
          <span className="font-medium text-ink">{base.branch_name ?? "its parent"}</span> at{" "}
          <span className="font-mono text-ink">{base.short_sha}</span> ({formatDate(base.timestamp)}) to its last commit
          {tip && (
            <>
              {" "}
              <span className="font-mono text-ink">{tip.short_sha}</span>
            </>
          )}
          .
        </p>
        <p className="mt-1 text-[11px] text-ink-muted">
          {base.method === "merge-base"
            ? "Like a pull request: work that arrived from the base branch through syncs is not counted."
            : "The branch's own commits, from its fork point."}
        </p>
      </div>

      <section aria-label="Branch changes" className="mt-4 overflow-hidden rounded-[6px] border border-hairline bg-surface pb-1">
        <div className="flex items-center gap-3 border-b border-hairline px-5 py-2">
          <h3 className={SECTION_LABEL}>
            Files changed <span className="tabular-nums">{changes.files.length.toLocaleString()}</span>
          </h3>
          <span className="font-mono text-[10px] tabular-nums">
            <span className="text-diff-add-ink">+{totals.add.toLocaleString()}</span>{" "}
            <span className="text-diff-del-ink">−{totals.del.toLocaleString()}</span>
          </span>
          <span className="flex-1" />
          {changes.files.length > 8 && (
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && query) {
                  e.preventDefault();
                  e.stopPropagation();
                  setQuery("");
                }
              }}
              aria-label="Filter files"
              placeholder="Filter files"
              className={cx(FIELD, "w-52")}
            />
          )}
        </div>
        {changes.files.length === 0 ? (
          <p className="px-5 py-3 text-[11.5px] text-ink-muted">No file changes compared with the base.</p>
        ) : (
          <ul>
            {files.map((f) => (
              <FileRow
                key={f.path}
                file={f}
                isOpen={!!open[f.path]}
                diff={diffs[`${review.branch_id}:${f.path}`]}
                onToggle={() => toggle(f.path)}
                inset="page"
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
