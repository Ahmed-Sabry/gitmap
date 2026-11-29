import type { Highlight } from "../types/gitmap";
import { drawCommits } from "./layers/commits";
import { drawConnectors } from "./layers/connectors";
import { drawGrid } from "./layers/grid";
import { drawMinimap } from "./layers/minimap";
import {
  buildSpotlight,
  resolveTheme,
  type LaneLabel,
  type LayerContext,
} from "./layers/shared";
import { drawLaneHeaders, drawSwimlanes } from "./layers/swimlanes";
import { drawTimeGuides, drawTimeRuler, layoutRuler } from "./layers/timeRuler";
import {
  getLodLevel,
  type PositionedBranch,
  type PositionedCommit,
  type SceneGeometry,
} from "./layoutGeometry";
import { getVisibleWorldRect, type ViewportState } from "./viewport";

export interface RenderOptions {
  theme: "dark" | "light";
  selectedCommitSha: string | null;
  hoveredCommitSha: string | null;
  hoveredBranchId: string | null;
  /** A lane selected as a whole, without a commit. */
  selectedBranchId?: string | null;
  /** What the spotlight highlights: a commit's lineage or a selected branch's relatives. */
  lineage: Highlight | null;
  /**
   * How far the lineage spotlight has eased in, 0..1. Defaults to fully on whenever `lineage`
   * is set; the canvas animates it (and keeps the outgoing lineage) for smooth transitions.
   */
  spotlightProgress?: number;
  /** Collects the lane names drawn this frame (e2e tests). */
  labelSink?: LaneLabel[];
}

/**
 * Paints one frame of the transit-atlas map. Layers, bottom to top:
 * time guidelines → drafting grid → corridors → fork/merge turnouts → stations → lane header
 * tabs → pinned time ruler.
 */
export function renderScene(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  dpr: number,
  vp: ViewportState,
  scene: SceneGeometry,
  opts: RenderOptions,
) {
  const theme = resolveTheme(opts.theme);

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.fillStyle = theme.background;
  ctx.fillRect(0, 0, width, height);

  const ruler = scene.branches.length > 0 ? layoutRuler(ctx, theme, vp, width, scene) : null;
  if (ruler) drawTimeGuides(ctx, theme, ruler, height);

  ctx.save();
  ctx.translate(vp.panX, vp.panY);
  ctx.scale(vp.zoom, vp.zoom);

  const lc: LayerContext = {
    ctx,
    theme,
    vp,
    view: getVisibleWorldRect(vp, width, height),
    width,
    height,
    lod: getLodLevel(vp.zoom),
    scene,
    spotlight: buildSpotlight(opts.lineage, opts.spotlightProgress ?? (opts.lineage ? 1 : 0)),
    px: 1 / vp.zoom,
    labelSink: opts.labelSink,
  };

  drawGrid(lc);
  drawSwimlanes(lc, {
    hoveredBranchId: opts.hoveredBranchId,
    selectedBranchId: opts.selectedBranchId ?? null,
  });
  drawConnectors(lc);
  drawCommits(lc, {
    selectedCommitSha: opts.selectedCommitSha,
    hoveredCommitSha: opts.hoveredCommitSha,
  });
  drawLaneHeaders(lc);
  ctx.restore();

  if (ruler) drawTimeRuler(ctx, theme, ruler, width);

  ctx.restore();
}

export function renderMinimap(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  dpr: number,
  vp: ViewportState,
  mainWidth: number,
  mainHeight: number,
  scene: SceneGeometry,
  theme: "dark" | "light",
) {
  drawMinimap(ctx, width, height, dpr, vp, mainWidth, mainHeight, scene, theme);
}

export function hitTestCommit(
  scene: SceneGeometry,
  worldX: number,
  worldY: number,
  radius = 14,
): PositionedCommit | null {
  const r2 = radius * radius;
  let best: PositionedCommit | null = null;
  let bestD2 = r2;
  for (const pc of scene.commits) {
    const dx = pc.x - worldX;
    const dy = pc.y - worldY;
    const d2 = dx * dx + dy * dy;
    if (d2 <= bestD2) {
      bestD2 = d2;
      best = pc;
    }
  }
  return best;
}

export function hitTestBranch(
  scene: SceneGeometry,
  worldX: number,
  worldY: number,
): PositionedBranch | null {
  for (let i = scene.branches.length - 1; i >= 0; i--) {
    const pb = scene.branches[i];
    if (
      worldX >= pb.rect.x &&
      worldX <= pb.rect.x + pb.rect.width &&
      worldY >= pb.rect.y &&
      worldY <= pb.rect.y + pb.rect.height
    ) {
      return pb;
    }
  }
  return null;
}
