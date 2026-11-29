import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { signalForStatus } from "../theme/canvasTheme";
import type { BranchReview, BranchStatus } from "../types/gitmap";
import { isMergeCommit } from "./branchStory";
import { formatDate } from "./LineageRail";

const LEFT = 132;
const RIGHT = 120;
const TOP_ROW = 34;
const ROW_GAP = 26;
const LABEL_ROW_GAP = 16;
const MAX_LABEL_ROWS = 6;
/** Rough width of a 10px label, for packing labels into rows without overlap. */
const labelWidth = (text: string) => text.length * 5.8 + 16;

const signal = (status: BranchStatus | undefined) =>
  `var(--signal-${signalForStatus(status ?? "Stale")})`;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

interface Below {
  key: string;
  /** Index of the commit it leaves from or arrives at. */
  at: number;
  name: string;
  status?: BranchStatus;
  kind: "in" | "child" | "sync-out";
  merged?: boolean;
  /** Label row, or -1 when there was no room for its label (its tooltip still names it). */
  row: number;
  labelX?: number;
}

interface TopRow {
  branchId: string;
  name: string;
  status: BranchStatus | undefined;
  y: number;
}

/**
 * One branch as a subway strip: its commits as evenly spaced stations on one line; the lanes
 * it was taken from and merged into run above it, with the fork curve down into its first
 * commit and merge curves up out of it; lanes merged into it arrive from below at their merge
 * commit and lanes taken from it leave downwards from their fork commit. Clicking a station
 * opens that commit.
 */
export function BranchStrip({
  review,
  statusOf,
  selectedSha,
  onSelectCommit,
}: {
  review: BranchReview;
  statusOf: (branchId: string) => BranchStatus | undefined;
  selectedSha: string | null;
  onSelectCommit: (sha: string) => void;
}) {
  // Space the stations to use the width available, within readable limits.
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxWidth, setBoxWidth] = useState(900);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const update = () => setBoxWidth(el.clientWidth || 900);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const geo = useMemo(() => {
    const commits = review.commits;
    const n = Math.max(1, commits.length);
    const room = (boxWidth - LEFT - RIGHT - 48) / Math.max(1, n - 1);
    const step = Math.max(8, Math.min(88, room));
    const x = (i: number) => LEFT + 24 + i * step;
    const index = new Map(commits.map((c, i) => [c.sha, i]));

    // Lanes above: the one it was taken from, then each lane it was merged into.
    const top: TopRow[] = [];
    const rowOf = (branchId: string, name: string) => {
      let row = top.find((r) => r.branchId === branchId);
      if (!row) {
        if (top.length >= 3) return top[top.length - 1];
        row = { branchId, name, status: statusOf(branchId), y: 0 };
        top.push(row);
      }
      return row;
    };
    if (review.taken_from) rowOf(review.taken_from.branch_id, review.taken_from.branch_name);
    for (const l of review.merged_into) {
      if (l.merge_type !== "SyncBackMerge") rowOf(l.branch_id, l.branch_name);
    }
    // The parent sits nearest the branch: the first row is drawn lowest.
    const topCount = top.length;
    top.forEach((r, i) => (r.y = TOP_ROW + (topCount - 1 - i) * ROW_GAP));
    const isTop = (id: string) => top.some((t) => t.branchId === id);

    // Lanes below: merged in, synced into, and taken from it.
    const below: Below[] = [];
    for (const l of review.merged_in) {
      if (l.merge_type === "SyncBackMerge" && isTop(l.branch_id)) continue;
      const i = index.get(l.merge_commit_sha);
      if (i !== undefined) below.push({ key: l.edge_id, at: i, name: l.branch_name, status: l.branch_status, kind: "in", row: -1 });
    }
    for (const l of review.merged_into) {
      if (l.merge_type !== "SyncBackMerge") continue;
      const i = index.get(l.source_tip_sha);
      if (i !== undefined) below.push({ key: l.edge_id, at: i, name: l.branch_name, status: l.branch_status, kind: "sync-out", row: -1 });
    }
    for (const c of review.children) {
      const i = index.get(c.fork_commit_sha);
      if (i !== undefined)
        below.push({ key: c.branch_id, at: i, name: c.branch_name, status: c.status, kind: "child", merged: c.merged_back, row: -1 });
    }
    below.sort((a, b) => a.at - b.at);

    // Pack the labels into rows, left to right, so none overlap.
    const reach = Math.max(step, 22);
    const rowEnds: number[] = [];
    for (const b of below) {
      const cx = b.kind === "in" ? Math.max(LEFT + 2, x(b.at) - reach) : x(b.at) + reach;
      const w = labelWidth(clip(b.name, 18));
      const start = cx - w / 2;
      let row = rowEnds.findIndex((end) => start > end + 6);
      if (row < 0 && rowEnds.length < MAX_LABEL_ROWS) row = rowEnds.push(-Infinity) - 1;
      if (row >= 0) rowEnds[row] = cx + w / 2;
      b.row = row;
      b.labelX = cx;
    }

    const mainY = topCount > 0 ? TOP_ROW + topCount * ROW_GAP + 34 : 36;
    const labelY = (k: number) => mainY + 46 + k * LABEL_ROW_GAP;
    const width = Math.max(boxWidth - 2, x(n - 1) + RIGHT);
    const height = labelY(Math.max(0, rowEnds.length - 1)) + (rowEnds.length > 0 ? 14 : -20);
    return { commits, step, reach, x, index, top, below, mainY, labelY, width, height };
  }, [review, statusOf, boxWidth]);

  const { commits, step, reach, x, index, top, below, mainY, labelY, width, height } = geo;
  const lane = signal(review.status);
  const ghost = review.status === "MergedAndDeleted";
  const firstX = x(0);
  const lastX = x(Math.max(0, commits.length - 1));
  const r = step >= 18 ? 4.5 : step >= 12 ? 3.5 : 2.5;
  const topRow = (id: string) => top.find((t) => t.branchId === id) ?? top[top.length - 1];

  // Curves arriving from the left never start before the lanes' labels end.
  const from = (px: number) => Math.max(LEFT + 2, px - reach);
  const curve = (x1: number, y1: number, x2: number, y2: number) => {
    const my = (y1 + y2) / 2;
    return `M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`;
  };

  return (
    <div ref={boxRef} className="overflow-x-auto rounded-[6px] border border-hairline bg-canvas" data-testid="branch-strip">
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Diagram of ${review.branch_name}: ${commits.length} commits, ${review.merged_in.length} merges in, ${review.merged_into.length} merges out, ${review.children.length} branches taken from it`}
        className="block font-sans"
      >
        <defs>
          <marker id="strip-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 8 4 L 0 8 z" fill="context-stroke" />
          </marker>
        </defs>

        {/* Lanes above */}
        {top.map((t) => (
          <g key={t.branchId}>
            <line x1={LEFT - 8} x2={width - 16} y1={t.y} y2={t.y} stroke={signal(t.status)} strokeOpacity={0.45} strokeWidth={2} />
            <text x={LEFT - 14} y={t.y + 3.5} textAnchor="end" className="fill-ink-secondary text-[10.5px]">
              {clip(t.name, 20)}
            </text>
          </g>
        ))}

        {/* The branch itself */}
        <text x={LEFT - 14} y={mainY + 4} textAnchor="end" className="fill-ink text-[11.5px] font-semibold">
          {clip(review.branch_name, 18)}
        </text>
        <line
          x1={firstX}
          x2={lastX}
          y1={mainY}
          y2={mainY}
          stroke={lane}
          strokeWidth={4}
          strokeLinecap="round"
          strokeDasharray={ghost ? "7 4" : undefined}
        />

        {/* Fork in */}
        {review.taken_from && (
          <path
            d={curve(from(firstX), topRow(review.taken_from.branch_id).y, firstX, mainY)}
            fill="none"
            stroke={lane}
            strokeWidth={2}
            strokeOpacity={0.8}
          >
            <title>{`Taken from ${review.taken_from.branch_name} at ${review.taken_from.base_commit_short_sha}, ${formatDate(review.taken_from.base_commit_timestamp)}`}</title>
          </path>
        )}

        {/* Merges out (and syncs into other lanes) */}
        {review.merged_into.map((l) => {
          const i = index.get(l.source_tip_sha);
          if (i === undefined || l.merge_type === "SyncBackMerge") return null;
          const row = topRow(l.branch_id);
          return (
            <path
              key={l.edge_id}
              d={curve(x(i), mainY, x(i) + reach, row.y)}
              fill="none"
              stroke="var(--signal-merged)"
              strokeWidth={2}
              strokeDasharray={l.merge_type === "SquashInferred" ? "2 3" : undefined}
              markerEnd="url(#strip-arrow)"
            >
              <title>{`Merged into ${l.branch_name} at ${l.merge_commit_short_sha}, ${formatDate(l.merge_timestamp)}`}</title>
            </path>
          );
        })}

        {/* Syncs from a lane above */}
        {review.merged_in.map((l) => {
          if (l.merge_type !== "SyncBackMerge") return null;
          const row = top.find((t) => t.branchId === l.branch_id);
          const i = index.get(l.merge_commit_sha);
          if (!row || i === undefined) return null;
          return (
            <path
              key={l.edge_id}
              d={curve(from(x(i)), row.y, x(i), mainY - r - 1)}
              fill="none"
              stroke={signal(l.branch_status)}
              strokeWidth={1.5}
              strokeDasharray="4 3"
              markerEnd="url(#strip-arrow)"
            >
              <title>{`Synced with ${l.branch_name} at ${l.merge_commit_short_sha}, ${formatDate(l.merge_timestamp)}`}</title>
            </path>
          );
        })}

        {/* Lanes below */}
        {below.map((b) => {
          const deepest = labelY(Math.max(0, b.row)) - 11;
          const y = b.row >= 0 ? deepest : mainY + 30;
          const px = x(b.at);
          const color = signal(b.status);
          const verb = b.kind === "in" ? "merged in" : b.kind === "child" ? "taken from it" : "synced from it";
          return (
            <g key={b.key}>
              <title>{`${b.name} ${verb}`}</title>
              {b.kind === "in" ? (
                <path d={curve(from(px), y, px, mainY + r + 1)} fill="none" stroke={color} strokeWidth={1.75} markerEnd="url(#strip-arrow)" />
              ) : (
                <path
                  d={curve(px, mainY + r, px + reach, y)}
                  fill="none"
                  stroke={color}
                  strokeWidth={b.kind === "sync-out" ? 1.25 : 1.75}
                  strokeDasharray={b.kind === "sync-out" ? "4 3" : b.merged ? undefined : "4 3"}
                  markerEnd={b.kind === "sync-out" ? "url(#strip-arrow)" : undefined}
                />
              )}
              {b.row >= 0 && (
                <text x={b.labelX} y={labelY(b.row)} textAnchor="middle" className="fill-ink-secondary text-[10px]">
                  {b.kind === "in" ? "↗ " : "↘ "}
                  {clip(b.name, 18)}
                </text>
              )}
            </g>
          );
        })}

        {/* Stations */}
        {commits.map((c, i) => {
          const selected = c.sha === selectedSha;
          const merge = isMergeCommit(c);
          return (
            <g
              key={c.sha}
              onClick={() => onSelectCommit(c.sha)}
              className="cursor-pointer"
              data-sha={c.sha}
            >
              <title>{`${c.short_sha} · ${c.summary} · ${c.author}, ${formatDate(c.timestamp)}`}</title>
              <circle cx={x(i)} cy={mainY} r={Math.max(r + 4, step / 2)} fill="transparent" />
              {selected && <circle cx={x(i)} cy={mainY} r={r + 4} fill="none" stroke="var(--accent)" strokeWidth={1.5} />}
              <circle
                cx={x(i)}
                cy={mainY}
                r={merge ? r + 1 : r}
                fill={selected ? "var(--accent)" : "var(--bg-canvas)"}
                stroke={selected ? "var(--bg-canvas)" : lane}
                strokeWidth={merge ? 2.25 : 1.75}
              />
              {merge && !selected && <circle cx={x(i)} cy={mainY} r={Math.max(1.2, r - 2)} fill={lane} />}
            </g>
          );
        })}

        {/* Ends */}
        {commits.length > 0 && (
          <>
            <text x={firstX} y={mainY - 12} textAnchor="middle" className="fill-ink-muted text-[9.5px] tabular-nums">
              {formatDate(commits[0].timestamp)}
            </text>
            {lastX - firstX > 110 && (
              <text x={lastX} y={mainY - 12} textAnchor="middle" className="fill-ink-muted text-[9.5px] tabular-nums">
                {formatDate(commits[commits.length - 1].timestamp)}
              </text>
            )}
          </>
        )}
        {review.total_commits > commits.length && (
          <text x={firstX - 12} y={mainY + 20} textAnchor="start" className="fill-ink-muted text-[9.5px]">
            {(review.total_commits - commits.length).toLocaleString()} older commits not shown
          </text>
        )}
      </svg>
    </div>
  );
}
