import type { BranchContainer, CommitNode } from "../types/gitmap";
import { formatDate } from "./LineageRail";
import { StatusBadge } from "./ui/StatusBadge";

export type HoverTarget =
  | { kind: "commit"; commit: CommitNode; branch: BranchContainer | undefined }
  | { kind: "lane"; branch: BranchContainer };

const CARD_W = 280;
const OFFSET = 14;

/**
 * A summary of what's under the pointer on the map: at overview zooms commit messages and
 * long lane names aren't drawn, so this is how to read the map without clicking everything.
 * Positioned in the map's own coordinates; never takes pointer events.
 */
export function MapHoverCard({
  target,
  x,
  y,
  boundsWidth,
  boundsHeight,
}: {
  target: HoverTarget;
  /** Anchor point in map (CSS px) coordinates. */
  x: number;
  y: number;
  boundsWidth: number;
  boundsHeight: number;
}) {
  // Prefer below-right of the anchor; flip to stay inside the map.
  const left = x + OFFSET + CARD_W > boundsWidth - 8 ? Math.max(8, x - OFFSET - CARD_W) : x + OFFSET;
  const estH = target.kind === "commit" ? 96 : 76;
  const top = y + OFFSET + estH > boundsHeight - 8 ? Math.max(8, y - OFFSET - estH) : y + OFFSET;

  return (
    <div
      role="tooltip"
      data-testid="map-hover-card"
      className="pointer-events-none absolute z-10 rounded-[6px] border border-hairline-strong bg-elevated px-3 py-2 text-[11px] shadow-[0_12px_32px_-12px_rgb(0_0_0/0.5)]"
      style={{ left, top, width: CARD_W }}
    >
      {target.kind === "commit" ? <CommitCard target={target} /> : <LaneCard target={target} />}
    </div>
  );
}

function CommitCard({ target }: { target: Extract<HoverTarget, { kind: "commit" }> }) {
  const { commit, branch } = target;
  return (
    <>
      <div className="line-clamp-2 text-[12px] leading-snug font-medium text-ink">{commit.summary}</div>
      <div className="mt-1 flex items-center gap-1.5 text-ink-muted">
        <span className="font-mono text-ink-secondary">{commit.short_sha}</span>
        <span aria-hidden>·</span>
        <span className="truncate">{commit.author}</span>
        <span aria-hidden>·</span>
        <span className="shrink-0 tabular-nums">{formatDate(commit.timestamp)}</span>
      </div>
      {branch && (
        <div className="mt-1.5 flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate text-ink-secondary">{branch.display_name}</span>
          {commit.tags.map((t) => (
            <span key={t} className="shrink-0 rounded-[3px] border border-hairline px-1 font-mono text-[10px] text-ink-muted">
              {t}
            </span>
          ))}
        </div>
      )}
    </>
  );
}

function LaneCard({ target }: { target: Extract<HoverTarget, { kind: "lane" }> }) {
  const { branch } = target;
  const firstTs = branch.first_ts;
  const lastTs = branch.last_ts;
  const n = branch.commit_shas.length;
  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 text-[12px] leading-snug font-medium break-all text-ink">{branch.display_name}</div>
        <StatusBadge status={branch.status} />
      </div>
      <div className="mt-1 text-ink-muted tabular-nums">
        {n} commit{n === 1 ? "" : "s"} · {formatDate(firstTs)}
        {lastTs !== firstTs && ` – ${formatDate(lastTs)}`}
      </div>
      <div className="mt-1 text-[10.5px] text-ink-muted">Click to select the branch · double-click to fit</div>
    </>
  );
}
