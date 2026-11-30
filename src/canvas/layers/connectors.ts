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

/** How far from a merge commit's centre its incoming link stops, clear of the station ring. */
const MERGE_TIP_GAP = 9.5;
const ARROW_LENGTH = 9;
const ARROW_HALF_WIDTH = 4;

/** Control points and end of a merge link from (x1, y1) to the commit at (x2, y2). */
export function mergeLinkPath(x1: number, y1: number, x2: number, y2: number) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  // Leave the source lane at once: the source is often not its lane's last commit, and a link
  // running along the track would seem to start at a later one.
  const c1x = x1 + Math.min(Math.max(28, Math.abs(dx) * 0.45), 70);
  const c1y = y1 + Math.sign(dy) * Math.min(Math.abs(dy) * 0.2, 18);
  // Arrive from the source lane's side, so the arrowhead shows where the merge came from.
  const c2x = x2 - Math.min(Math.abs(dx) * 0.3, 46);
  const c2y = y2 - Math.sign(dy) * Math.min(Math.abs(dy) * 0.55, 52);
  const len = Math.hypot(x2 - c2x, y2 - c2y) || 1;
  const ux = (x2 - c2x) / len;
  const uy = (y2 - c2y) / len;
  return {
    c1x,
    c1y,
    c2x,
    c2y,
    /** The arrowhead's point. */
    tipX: x2 - ux * MERGE_TIP_GAP,
    tipY: y2 - uy * MERGE_TIP_GAP,
    /** Unit direction of travel at the arrowhead. */
    ux,
    uy,
  };
}

/**
 * Merge link: runs from the source commit into the merge commit, arriving at an angle and
 * ending in an arrowhead that points at it.
 */
function mergeLink(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  dash: number[],
  casing: string,
) {
  const p = mergeLinkPath(x1, y1, x2, y2);
  const baseX = p.tipX - p.ux * ARROW_LENGTH;
  const baseY = p.tipY - p.uy * ARROW_LENGTH;

  // Casing: a band of the map's background under the link, so where it crosses other lanes'
  // tracks it reads as passing over them rather than joining them.
  const width = ctx.lineWidth;
  const color = ctx.strokeStyle;
  ctx.strokeStyle = casing;
  ctx.lineWidth = width + 3;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.bezierCurveTo(p.c1x, p.c1y, p.c2x, p.c2y, baseX, baseY);
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;

  ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  // The line stops inside the head so its round cap never pokes out of the point.
  ctx.bezierCurveTo(p.c1x, p.c1y, p.c2x, p.c2y, baseX + p.ux * 2, baseY + p.uy * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.beginPath();
  ctx.moveTo(p.tipX, p.tipY);
  ctx.lineTo(baseX - p.uy * ARROW_HALF_WIDTH, baseY + p.ux * ARROW_HALF_WIDTH);
  ctx.lineTo(baseX + p.uy * ARROW_HALF_WIDTH, baseY - p.ux * ARROW_HALF_WIDTH);
  ctx.closePath();
  ctx.fillStyle = ctx.strokeStyle;
  ctx.fill();
}

function junction(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

/**
 * A merge between two branches is a solid arrow in the source lane's colour, whichever way it
 * goes: a branch delivered into its target, or a parent merged down into a branch. Only a pull
 * of a branch's own remote work is drawn quietly (dashed), and an inferred squash dotted.
 */
function edgeStyle(lc: LayerContext, edge: MergeEdge): { color: string; dash: number[] } {
  const { theme, scene, px } = lc;
  const from = scene.branchById.get(edge.from_branch_id);
  if (edge.merge_type === "SyncBackMerge" && from?.branch.status === "Pulled") {
    return { color: theme.signals.pulled, dash: [5 * px, 4 * px] };
  }
  if (edge.is_inferred || edge.merge_type === "SquashInferred") {
    return { color: theme.signals.squash, dash: [0.5 * px, 4 * px] };
  }
  return {
    color: from ? laneSignal(theme, from.branch.status) : theme.signals.merged,
    dash: [],
  };
}

/** Fork turnouts (parent commit → child corridor) and merge links (source commit → merge commit). */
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
    mergeLink(ctx, src.x, src.y, dst.x, dst.y, dash, withAlpha(theme.background, 0.85));
    junction(ctx, dst.x, dst.y, JUNCTION_R + px, color);
    junction(ctx, dst.x, dst.y, JUNCTION_R - 1.25, junctionFill);
    ctx.restore();
  }
}
