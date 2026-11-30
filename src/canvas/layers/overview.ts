import { withAlpha } from "../../theme/canvasTheme";
import type { BranchStatus } from "../../types/gitmap";
import type { PositionedBranch } from "../layoutGeometry";
import { rectsIntersect, zoomY } from "../viewport";
import { laneSignal, truncateText, type LayerContext } from "./shared";

/**
 * The whole history's shape, for zoom levels where corridors and stations would be specks: each
 * lane is a line (bold for trunks, faint for deleted branches), forks and merges are hairlines,
 * and lane names are drawn only where they fit without overlapping. Strokes are batched by
 * style, so tens of thousands of lanes and links stay cheap to draw.
 *
 * Drawn in screen space (the canvas is not transformed): the two axes scale differently here,
 * rows keeping a minimum height (`zoomY`) while time keeps shrinking, and lines must stay crisp.
 */
export interface OverviewMarks {
  hoveredBranchId: string | null;
  selectedBranchId: string | null;
}

interface Stroke {
  color: string;
  width: number;
  alpha: number;
}

/** Interned stroke styles: one object (and map key) per distinct style, not one per line. */
const strokeCache = new Map<string, Stroke>();
function stroke(color: string, width: number, alpha: number): Stroke {
  const key = `${color}|${width}|${alpha.toFixed(3)}`;
  let s = strokeCache.get(key);
  if (!s) {
    s = { color, width, alpha };
    strokeCache.set(key, s);
  }
  return s;
}

/** Line style of a lane in the overview, in screen pixels. */
function laneStroke(status: BranchStatus): { width: number; alpha: number } {
  switch (status) {
    case "Trunk":
      return { width: 3, alpha: 1 };
    case "MergedAndDeleted":
      return { width: 1.25, alpha: 0.5 };
    case "Pulled":
      return { width: 1, alpha: 0.35 };
    default:
      return { width: 2, alpha: 0.9 };
  }
}

/** Lines grouped by style, so each style is one path. */
class Batches {
  private groups = new Map<Stroke, number[]>();

  add(style: Stroke, x1: number, y1: number, x2: number, y2: number) {
    let coords = this.groups.get(style);
    if (!coords) {
      coords = [];
      this.groups.set(style, coords);
    }
    coords.push(x1, y1, x2, y2);
  }

  /** Strokes every group; coordinates and widths are in screen pixels. */
  draw(ctx: CanvasRenderingContext2D) {
    for (const [style, coords] of this.groups) {
      ctx.globalAlpha = style.alpha;
      ctx.strokeStyle = style.color;
      ctx.lineWidth = style.width;
      ctx.beginPath();
      for (let i = 0; i < coords.length; i += 4) {
        ctx.moveTo(coords[i], coords[i + 1]);
        ctx.lineTo(coords[i + 2], coords[i + 3]);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
}

const DIMMED = 0.18;

export function drawOverview(lc: LayerContext, marks: OverviewMarks) {
  const { ctx, theme, view, scene, spotlight, vp } = lc;
  const dim = (isHi: boolean) => (spotlight.active && !isHi ? 1 - (1 - DIMMED) * spotlight.progress : 1);
  const zy = zoomY(vp.zoom);
  const sx = (x: number) => x * vp.zoom + vp.panX;
  const sy = (y: number) => y * zy + vp.panY;
  const minLen = 2;

  ctx.save();
  ctx.lineCap = "round";

  // Links first, under the lanes: hairlines. Deleted branches' links are the faintest: there
  // are thousands of them (synapse: 3,000+), and at full strength they hide the lanes.
  const links = new Batches();
  // Styles are looked up per line (50k+ on a whole vscode history), so build each once a frame.
  const linkStyles = new Map<string, Stroke>();
  const linkStyle = (status: BranchStatus | undefined, isHi: boolean): Stroke => {
    const key = `${status}${isHi}`;
    let s = linkStyles.get(key);
    if (!s) {
      s = stroke(
        status ? laneSignal(theme, status) : theme.signals.merged,
        isHi ? 1.75 : 1,
        isHi
          ? 0.8
          : (status === "MergedAndDeleted" || status === "Pulled" ? 0.12 : status === "Trunk" ? 0.5 : 0.3) * dim(false),
      );
      linkStyles.set(key, s);
    }
    return s;
  };
  for (const pb of scene.branches) {
    const sha = pb.branch.fork_commit_sha;
    const fork = sha ? scene.commitBySha.get(sha) : undefined;
    if (!fork) continue;
    const tx = pb.rect.x;
    const ty = pb.rect.y + pb.rect.height / 2;
    if (!segmentVisible(fork.x, fork.y, tx, ty, lc)) continue;
    const isHi = spotlight.branches.has(pb.branch.id);
    links.add(linkStyle(pb.branch.status, isHi), sx(fork.x), sy(fork.y), sx(tx), sy(ty));
  }
  for (const edge of scene.edges) {
    const src = scene.commitBySha.get(edge.source_tip_sha);
    const dst = scene.commitBySha.get(edge.merge_commit_sha);
    if (!src || !dst || !segmentVisible(src.x, src.y, dst.x, dst.y, lc)) continue;
    const from = scene.branchById.get(edge.from_branch_id);
    links.add(linkStyle(from?.branch.status, spotlight.edges.has(edge.id)), sx(src.x), sy(src.y), sx(dst.x), sy(dst.y));
  }
  links.draw(ctx);

  // Lanes.
  const lanes = new Batches();
  const laneStyles = new Map<string, Stroke>();
  const laneStyle = (status: BranchStatus, isHi: boolean): Stroke => {
    const key = `${status}${isHi}`;
    let s = laneStyles.get(key);
    if (!s) {
      const { width, alpha } = laneStroke(status);
      s = stroke(laneSignal(theme, status), width + (isHi ? 1 : 0), alpha * dim(isHi));
      laneStyles.set(key, s);
    }
    return s;
  };
  const top: PositionedBranch[] = [];
  for (const pb of scene.branches) {
    if (!rectsIntersect(pb.rect, view)) continue;
    const isHi = spotlight.branches.has(pb.branch.id);
    const hovered = marks.hoveredBranchId === pb.branch.id;
    const selected = marks.selectedBranchId === pb.branch.id;
    if (hovered || selected) top.push(pb);
    const y = sy(pb.rect.y + pb.rect.height / 2);
    const x1 = sx(pb.rect.x);
    const x2 = Math.max(sx(pb.rect.x + pb.rect.width), x1 + minLen);
    lanes.add(
      laneStyle(pb.branch.status, isHi),
      x1,
      y,
      x2,
      y,
    );
  }
  lanes.draw(ctx);

  // The hovered and selected lanes: a halo in the accent / signal, on top.
  for (const pb of top) {
    const y = sy(pb.rect.y + pb.rect.height / 2);
    const selected = marks.selectedBranchId === pb.branch.id;
    ctx.strokeStyle = selected ? theme.accent : withAlpha(laneSignal(theme, pb.branch.status), 0.6);
    ctx.lineWidth = selected ? 6 : 5;
    ctx.globalAlpha = selected ? 0.9 : 0.5;
    ctx.beginPath();
    ctx.moveTo(sx(pb.rect.x), y);
    ctx.lineTo(Math.max(sx(pb.rect.x + pb.rect.width), sx(pb.rect.x) + minLen), y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  drawOverviewLabels(lc);
  ctx.restore();
}

function segmentVisible(x1: number, y1: number, x2: number, y2: number, lc: LayerContext): boolean {
  const { view, vp } = lc;
  // Skip links shorter than a pixel: they would only darken the lane they sit on.
  if (Math.abs(x2 - x1) * vp.zoom < 1 && Math.abs(y2 - y1) * zoomY(vp.zoom) < 1) return false;
  return (
    Math.max(x1, x2) >= view.x &&
    Math.min(x1, x2) <= view.x + view.width &&
    Math.max(y1, y2) >= view.y &&
    Math.min(y1, y2) <= view.y + view.height
  );
}

/** How much a lane's name matters when names compete for space. */
function labelRank(pb: PositionedBranch): number {
  switch (pb.branch.status) {
    case "Trunk":
      return 0;
    case "Active":
      return 1;
    case "Merged":
    case "Stale":
      return 2;
    default:
      return 3;
  }
}

/** Lanes in the order their names compete for space, sorted once per scene. */
const labelOrders = new WeakMap<readonly PositionedBranch[], PositionedBranch[]>();
function labelOrder(branches: readonly PositionedBranch[]): PositionedBranch[] {
  let order = labelOrders.get(branches);
  if (!order) {
    order = [...branches].sort((a, b) => labelRank(a) - labelRank(b) || b.rect.width - a.rect.width);
    labelOrders.set(branches, order);
  }
  return order;
}

/** Most names drawn per frame; past this the picture is lines anyway. */
const MAX_LABELS = 400;

/**
 * Lane names that fit: trunks and live branches first, then the longest lanes, each placed at
 * its lane's visible start and skipped if it would overlap a name already placed.
 */
function drawOverviewLabels(lc: LayerContext) {
  const { ctx, theme, view, scene, spotlight, vp, width } = lc;
  const zy = zoomY(vp.zoom);
  const sx = (x: number) => x * vp.zoom + vp.panX;
  const sy = (y: number) => y * zy + vp.panY;
  const font = 10;
  const padX = 4;
  const chipH = font + 4;
  const minScreenLen = 48;

  const candidates = labelOrder(scene.branches).filter(
    (pb) =>
      rectsIntersect(pb.rect, view) &&
      (pb.branch.kind === "Trunk" ||
        (Math.min(sx(pb.rect.x + pb.rect.width), width) - Math.max(sx(pb.rect.x), 0)) >= minScreenLen),
  );

  ctx.font = `600 ${font}px ${theme.fonts.sans}`;
  ctx.textBaseline = "middle";
  const placed: { x1: number; y1: number; x2: number; y2: number }[] = [];
  let drawn = 0;
  for (const pb of candidates) {
    if (drawn >= MAX_LABELS) break;
    const y = sy(pb.rect.y + pb.rect.height / 2);
    const left = Math.max(sx(pb.rect.x), 6);
    const right = Math.min(sx(pb.rect.x + pb.rect.width), sx(pb.labelLimitX), width);
    const text = truncateText(ctx, pb.branch.display_name, Math.min(right - left, 260) - padX * 2);
    if (!text || text === "…") continue;
    const w = ctx.measureText(text).width + padX * 2;
    // Above the line, so the line itself stays visible.
    const box = { x1: left, y1: y - chipH - 1, x2: left + w, y2: y - 1 };
    if (placed.some((p) => box.x1 < p.x2 && box.x2 > p.x1 && box.y1 < p.y2 && box.y2 > p.y1)) continue;
    placed.push(box);
    drawn++;

    const isHi = spotlight.branches.has(pb.branch.id);
    ctx.globalAlpha = spotlight.active && !isHi ? DIMMED : 1;
    ctx.fillStyle = withAlpha(theme.background, 0.85);
    ctx.fillRect(box.x1, box.y1, w, chipH);
    ctx.fillStyle = pb.branch.status === "MergedAndDeleted" ? theme.inkSecondary : theme.ink;
    ctx.fillText(text, box.x1 + padX, (box.y1 + box.y2) / 2 + 0.5);
    // Recorded in world units, like the other layers' labels.
    lc.labelSink?.push({
      branchId: pb.branch.id,
      text,
      x: (box.x1 - vp.panX) / vp.zoom,
      y: (box.y1 - vp.panY) / zy,
      width: w / vp.zoom,
      height: chipH / zy,
    });
  }
  ctx.globalAlpha = 1;
}
