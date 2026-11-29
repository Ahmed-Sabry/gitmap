import { withAlpha } from "../../theme/canvasTheme";
import type { MergeEdge } from "../../types/gitmap";
import { rectsIntersect } from "../viewport";
import {
  laneSignal,
  segmentBounds,
  spotAlpha,
  spotEmphasis,
  type LayerContext,
} from "./shared";

const JUNCTION_R = 3;
/** Where a fork turnout lands on the child corridor, measured from its left edge. */
export const FORK_LANDING_INSET = 18;

/**
 * Rail turnout: leaves and arrives horizontally (tangent to both tracks), bending through the
 * gap between them.
 */
function turnout(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
  const reach = Math.max(28, Math.abs(x2 - x1) * 0.5);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.bezierCurveTo(x1 + reach, y1, x2 - reach, y2, x2, y2);
  ctx.stroke();
}

function junction(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function edgeStyle(lc: LayerContext, edge: MergeEdge): { color: string; dash: number[] } {
  const { theme, scene, px } = lc;
  if (edge.merge_type === "SyncBackMerge") {
    return { color: theme.signals.stale, dash: [5 * px, 4 * px] };
  }
  if (edge.is_inferred || edge.merge_type === "SquashInferred") {
    return { color: theme.signals.squash, dash: [0.5 * px, 4 * px] };
  }
  const from = scene.branchById.get(edge.from_branch_id);
  return {
    color: from ? laneSignal(theme, from.branch.status) : theme.signals.merged,
    dash: [],
  };
}

/** Fork turnouts (parent commit → child corridor) and merge turnouts (tip → merge commit). */
export function drawConnectors(lc: LayerContext) {
  const { ctx, theme, view, scene, spotlight, px } = lc;
  const junctionFill = theme.background;

  // Forks
  for (const pb of scene.branches) {
    if (!pb.branch.fork_commit_sha) continue;
    const fork = scene.commitBySha.get(pb.branch.fork_commit_sha);
    if (!fork) continue;
    const tx = pb.rect.x + FORK_LANDING_INSET;
    const ty = pb.rect.y + pb.rect.height / 2;
    if (!rectsIntersect(segmentBounds(fork.x, fork.y, tx, ty), view)) continue;

    const isHi = spotlight.branches.has(pb.branch.id) && spotlight.shas.has(fork.commit.sha);
    const emphasis = spotEmphasis(spotlight, isHi);
    const signal = laneSignal(theme, pb.branch.status);

    ctx.save();
    ctx.globalAlpha = spotAlpha(spotlight, isHi);
    ctx.strokeStyle = withAlpha(signal, 0.7 + 0.3 * emphasis);
    ctx.lineWidth = 1.75 + emphasis;
    ctx.lineCap = "round";
    turnout(ctx, fork.x, fork.y, tx, ty);
    // Junction where the turnout leaves the parent track: a ring in the child's signal.
    junction(ctx, fork.x, fork.y, JUNCTION_R + px, signal);
    junction(ctx, fork.x, fork.y, JUNCTION_R - 1.25, junctionFill);
    ctx.restore();
  }

  // Merges
  for (const edge of scene.edges) {
    const src = scene.commitBySha.get(edge.source_tip_sha);
    const dst = scene.commitBySha.get(edge.merge_commit_sha);
    if (!src || !dst) continue;
    if (!rectsIntersect(segmentBounds(src.x, src.y, dst.x, dst.y), view)) continue;

    const isHi = spotlight.edges.has(edge.id);
    const emphasis = spotEmphasis(spotlight, isHi);
    const { color, dash } = edgeStyle(lc, edge);

    ctx.save();
    ctx.globalAlpha = spotAlpha(spotlight, isHi);
    ctx.strokeStyle = withAlpha(color, dash.length ? 0.85 : 0.75 + 0.25 * emphasis);
    ctx.lineWidth = 1.75 + emphasis;
    ctx.lineCap = "round";
    ctx.setLineDash(dash);
    turnout(ctx, src.x, src.y, dst.x, dst.y);
    ctx.setLineDash([]);
    junction(ctx, dst.x, dst.y, JUNCTION_R + px, color);
    junction(ctx, dst.x, dst.y, JUNCTION_R - 1.25, junctionFill);
    ctx.restore();
  }
}
