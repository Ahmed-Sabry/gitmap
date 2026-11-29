import { Crosshair, Tag } from "lucide-react";
import type { ReactNode } from "react";
import { signalForStatus } from "../theme/canvasTheme";
import type { BranchStatus, LineageInfo } from "../types/gitmap";
import { StatusBadge } from "./ui/StatusBadge";
import { cx, FOCUS_RING } from "./ui/styles";

export interface LineageRailProps {
  lineage: LineageInfo;
  /** Status of any lane by id, so origin and destination stations take their lane's signal. */
  statusOf: (branchId: string) => BranchStatus | undefined;
  onLocate: (sha: string) => void;
  /**
   * The rail of a whole branch rather than of one commit: the middle station is the branch
   * itself (with its commit count and active period) instead of the commit's position in it.
   */
  branch?: { totalCommits: number; firstTs: number; lastTs: number };
}

export function formatDate(unixSec: number): string {
  if (!unixSec) return "—";
  return new Date(unixSec * 1000).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

const signal = (status: BranchStatus | undefined) =>
  `var(--signal-${signalForStatus(status ?? "Stale")})`;

/** Height of the gutter above each station's centre; keeps nodes level with the first text line. */
const NODE_Y = 9;
const GUTTER = 20;
const BG = "var(--bg-surface)";

type Glyph = "ring" | "beacon" | "merge" | "open" | "reach";

/** Station glyphs, the same vocabulary the map draws. */
function Node({ glyph, color }: { glyph: Glyph; color: string }) {
  const c = GUTTER / 2;
  return (
    <svg
      aria-hidden
      width={GUTTER}
      height={GUTTER}
      viewBox={`0 0 ${GUTTER} ${GUTTER}`}
      className="absolute left-0 overflow-visible"
      style={{ top: NODE_Y - c }}
    >
      {glyph === "ring" && <circle cx={c} cy={c} r={4.5} fill={BG} stroke={color} strokeWidth={1.75} />}
      {glyph === "reach" && <circle cx={c} cy={c} r={3} fill={BG} stroke={color} strokeWidth={1.5} />}
      {glyph === "merge" && (
        <>
          <circle cx={c} cy={c} r={5} fill={BG} stroke={color} strokeWidth={1.5} />
          <circle cx={c} cy={c} r={2.2} fill="none" stroke={color} strokeWidth={1.25} />
        </>
      )}
      {glyph === "open" && (
        <circle cx={c} cy={c} r={4.5} fill={BG} stroke={color} strokeWidth={1.5} strokeDasharray="2.2 1.8" />
      )}
      {glyph === "beacon" && (
        <>
          <circle cx={c} cy={c} r={8} fill="none" stroke="var(--accent)" strokeOpacity={0.3} />
          <circle cx={c} cy={c} r={4.75} fill="var(--accent)" stroke={BG} strokeWidth={1.5} />
        </>
      )}
    </svg>
  );
}

interface Segment {
  color: string;
  dashed?: boolean;
}

/** One vertical run of the spine inside a station's gutter. */
function Spine({ segment, part }: { segment: Segment; part: "above" | "below" }) {
  return (
    <svg
      aria-hidden
      width={GUTTER}
      className="absolute left-0"
      style={part === "above" ? { top: 0, height: NODE_Y } : { top: NODE_Y, bottom: 0, height: `calc(100% - ${NODE_Y}px)` }}
    >
      <line
        x1={GUTTER / 2}
        x2={GUTTER / 2}
        y1="0"
        y2="100%"
        stroke={segment.color}
        strokeWidth={1.75}
        strokeDasharray={segment.dashed ? "3 3" : undefined}
        strokeOpacity={segment.dashed ? 0.8 : 0.9}
      />
    </svg>
  );
}

function Station({
  label,
  glyph,
  color,
  above,
  below,
  children,
}: {
  /** Omitted for follow-on stations of a list, which then centre on their first line. */
  label?: string;
  glyph: Glyph;
  color: string;
  above?: Segment;
  below?: Segment;
  children: ReactNode;
}) {
  return (
    <li className="relative grid grid-cols-[20px_minmax(0,1fr)] gap-x-2.5">
      <div className="relative">
        {above && <Spine segment={above} part="above" />}
        {below && <Spine segment={below} part="below" />}
        <Node glyph={glyph} color={color} />
      </div>
      <div className={cx("min-w-0", below && "pb-4")}>
        {label && (
          <div className="flex h-[18px] items-center font-mono text-[9.5px] font-medium tracking-[0.12em] text-ink-muted uppercase">
            {label}
          </div>
        )}
        {children}
      </div>
    </li>
  );
}

export function LocateButton({ sha, onLocate, label }: { sha: string; onLocate: (sha: string) => void; label: string }) {
  return (
    <button
      type="button"
      onClick={() => onLocate(sha)}
      aria-label={`Locate ${label} on the map`}
      title="Locate on the map"
      className={cx(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-[4px] border border-hairline px-1.5 font-mono text-[10px] text-ink-secondary transition-colors",
        "hover:border-hairline-strong hover:bg-hover hover:text-ink",
        FOCUS_RING,
      )}
    >
      <Crosshair className="h-2.5 w-2.5" />
      Locate
    </button>
  );
}

function Sha({ children }: { children: ReactNode }) {
  return <span className="font-mono text-[10.5px] text-ink">{children}</span>;
}

/**
 * The selected commit's story as a connected vertical rail mirroring the map: where its lane
 * was taken from, the lane it was created in (the accent "you are here" station), and where it
 * went — the direct merge target, every lane it later reached, and the tags that contain it.
 */
/** "Mar 3 – Mar 9, 2026", or one date when both fall on the same day. */
export function formatRange(fromSec: number, toSec: number): string {
  const a = formatDate(fromSec);
  const b = formatDate(toSec);
  return a === b ? a : `${a} – ${b}`;
}

export function LineageRail({ lineage, statusOf, onLocate, branch: whole }: LineageRailProps) {
  const { taken_from: origin, created_in: branch, merged_into: dest } = lineage;
  const branchColor = signal(branch.status);
  const onTrunk = !dest.is_merged && branch.status === "Trunk";
  const merged = "var(--signal-merged)";

  // Fork run in the lane's colour (as the map's fork connector); onward run merged, or dashed
  // while the lane is still open.
  const intoBranch: Segment = { color: branchColor };
  const outOfBranch: Segment = dest.is_merged
    ? { color: merged }
    : onTrunk
      ? { color: branchColor }
      : { color: "var(--signal-stale)", dashed: true };

  const position = branch.total_commits_in_branch
    ? Math.min(1, Math.max(0, (branch.commit_index - 1) / Math.max(1, branch.total_commits_in_branch - 1)))
    : 0;

  return (
    <ol aria-label="Lineage" className="text-[11px]">
      <Station
        label="Taken from"
        glyph={origin ? "ring" : "open"}
        color={origin ? signal(statusOf(origin.branch_id)) : "var(--ink-muted)"}
        below={intoBranch}
      >
        {origin ? (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-[12.5px] font-medium text-ink" title={origin.branch_name}>
                {origin.branch_name}
              </span>
              <LocateButton sha={origin.base_commit_sha} onLocate={onLocate} label="fork point" />
            </div>
            <div className="mt-0.5 truncate text-ink-secondary" title={origin.base_commit_summary}>
              <Sha>{origin.base_commit_short_sha}</Sha> · {origin.base_commit_summary}
            </div>
            <div className="mt-0.5 text-[10.5px] text-ink-muted">
              Forked {formatDate(origin.base_commit_timestamp)}
            </div>
          </>
        ) : (
          <div className="text-[12.5px] text-ink-secondary">Root of the mainline</div>
        )}
      </Station>

      <Station
        label={whole ? "This branch" : "Created in"}
        glyph="beacon"
        color={branchColor}
        above={intoBranch}
        below={outOfBranch}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[12.5px] font-semibold text-ink" title={branch.branch_name}>
            {branch.branch_name}
          </span>
          <StatusBadge status={branch.status} />
        </div>
        {whole ? (
          <div className="mt-1 text-ink-secondary tabular-nums">
            {whole.totalCommits.toLocaleString()} commit{whole.totalCommits === 1 ? "" : "s"} ·{" "}
            {formatRange(whole.firstTs, whole.lastTs)}
          </div>
        ) : (
        <div className="mt-1.5 flex items-center gap-2.5">
          <span className="shrink-0 text-ink-secondary tabular-nums">
            Commit {branch.commit_index} of {branch.total_commits_in_branch}
          </span>
          {branch.total_commits_in_branch > 1 && (
            <span aria-hidden className="relative mx-1 h-[3px] flex-1 rounded-full bg-hairline-strong">
              <span
                className="absolute top-1/2 h-[7px] w-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent"
                style={{ left: `${position * 100}%` }}
              />
            </span>
          )}
        </div>
        )}
      </Station>

      {onTrunk ? (
        <Station label="Merged into" glyph="ring" color={branchColor} above={outOfBranch}>
          <div className="text-[12.5px] text-ink-secondary">On the trunk itself</div>
          <Tags tags={dest.containing_tags} />
        </Station>
      ) : !dest.is_merged ? (
        <Station label="Merged into" glyph="open" color="var(--signal-active)" above={outOfBranch}>
          <div className="text-[12.5px] text-ink-secondary">Open — not merged yet</div>
          <Tags tags={dest.containing_tags} />
        </Station>
      ) : (
        <>
          <Station
            label="Merged into"
            glyph="merge"
            color={dest.direct_target ? signal(statusOf(dest.direct_target.branch_id)) : merged}
            above={outOfBranch}
            below={dest.downstream_reach.length > 0 ? { color: merged, dashed: true } : undefined}
          >
            {dest.direct_target ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="truncate text-[12.5px] font-medium text-ink"
                    title={dest.direct_target.branch_name}
                  >
                    {dest.direct_target.branch_name}
                  </span>
                  <LocateButton
                    sha={dest.direct_target.merge_commit_sha}
                    onLocate={onLocate}
                    label="merge commit"
                  />
                </div>
                <div className="mt-0.5 text-ink-secondary">
                  Via <Sha>{dest.direct_target.merge_commit_short_sha}</Sha> ·{" "}
                  {formatDate(dest.direct_target.merge_timestamp)}
                  {dest.direct_target.merger && <> · {dest.direct_target.merger}</>}
                </div>
              </>
            ) : (
              <div className="text-[12.5px] text-ink-secondary">
                {branch.status === "Trunk"
                  ? dest.downstream_reach.length > 0
                    ? "Stays on the trunk; later carried into the lanes below"
                    : "On the trunk itself"
                  : dest.downstream_reach.length > 0
                    ? "No direct merge; reached the lanes below through later merges"
                    : "Merged, but the merge is outside this time window"}
              </div>
            )}
            {dest.downstream_reach.length === 0 && <Tags tags={dest.containing_tags} />}
          </Station>

          {dest.downstream_reach.map((reach, i) => {
            const last = i === dest.downstream_reach.length - 1;
            return (
              <Station
                key={reach.branch_id}
                label={i === 0 ? "Also reached" : undefined}
                glyph="reach"
                color={signal(statusOf(reach.branch_id))}
                above={{ color: merged, dashed: true }}
                below={last ? undefined : { color: merged, dashed: true }}
              >
                <div className="flex min-h-[18px] items-center justify-between gap-2">
                  <span className="truncate text-[12px] text-ink" title={reach.branch_name}>
                    {reach.branch_name}
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <span className="font-mono text-[10px] text-ink-muted">{reach.via_merge_short_sha}</span>
                    <LocateButton sha={reach.via_merge_sha} onLocate={onLocate} label={`merge into ${reach.branch_name}`} />
                  </span>
                </div>
                {last && <Tags tags={dest.containing_tags} />}
              </Station>
            );
          })}
        </>
      )}
    </ol>
  );
}

function Tags({ tags }: { tags: string[] }) {
  if (tags.length === 0) return null;
  return (
    <ul aria-label="Tags containing this commit" className="mt-2 flex flex-wrap gap-1">
      {tags.map((tag) => (
        <li
          key={tag}
          className="inline-flex h-5 items-center gap-1 rounded-[4px] border border-hairline-strong bg-elevated px-1.5 font-mono text-[10px] text-ink-secondary"
        >
          <Tag className="h-2.5 w-2.5 text-ink-muted" />
          {tag}
        </li>
      ))}
    </ul>
  );
}
