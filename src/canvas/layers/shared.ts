import type { BranchStatus, Highlight } from "../../types/gitmap";
import { getCanvasTheme, signalForStatus, type CanvasTheme } from "../../theme/canvasTheme";
import type { SceneGeometry } from "../layoutGeometry";
import type { ViewportState, WorldRect } from "../viewport";

export type Lod = "overview" | "macro" | "mid" | "micro";

/** Lineage spotlight: what is highlighted and how far the dimming has eased in (0..1). */
export interface Spotlight {
  active: boolean;
  progress: number;
  shas: ReadonlySet<string>;
  branches: ReadonlySet<string>;
  edges: ReadonlySet<string>;
}

/** Everything a layer needs for one frame. World-space layers draw after the viewport transform. */
export interface LayerContext {
  ctx: CanvasRenderingContext2D;
  theme: CanvasTheme;
  vp: ViewportState;
  /** Visible world rectangle. */
  view: WorldRect;
  /** Screen size in CSS pixels. */
  width: number;
  height: number;
  lod: Lod;
  scene: SceneGeometry;
  spotlight: Spotlight;
  /** One screen pixel in world units — for hairlines that stay 1px at any zoom. */
  px: number;
  /** When set, every lane name drawn is recorded here (world coordinates), for tests. */
  labelSink?: LaneLabel[];
}

export interface LaneLabel {
  branchId: string;
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

const DIMMED_ALPHA = 0.18;

export function buildSpotlight(lineage: Highlight | null, progress: number): Spotlight {
  return {
    active: !!lineage && progress > 0,
    progress: lineage ? Math.max(0, Math.min(1, progress)) : 0,
    shas: new Set(lineage?.highlight_shas ?? []),
    branches: new Set(lineage?.highlight_branch_ids ?? []),
    edges: new Set(lineage?.highlight_edge_ids ?? []),
  };
}

/** Opacity for an element: full when highlighted or no spotlight, eased down otherwise. */
export function spotAlpha(s: Spotlight, isHi: boolean): number {
  if (!s.active || isHi) return 1;
  return 1 - (1 - DIMMED_ALPHA) * s.progress;
}

/** 0..1 emphasis for a highlighted element (thicker strokes as the spotlight eases in). */
export function spotEmphasis(s: Spotlight, isHi: boolean): number {
  return s.active && isHi ? s.progress : 0;
}

export function laneSignal(theme: CanvasTheme, status: BranchStatus): string {
  return theme.signals[signalForStatus(status)];
}

export function resolveTheme(mode: "dark" | "light"): CanvasTheme {
  return getCanvasTheme(mode);
}

export function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (maxWidth <= 0) return "";
  if (ctx.measureText(text).width <= maxWidth) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(text.slice(0, mid) + "…").width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return lo <= 1 ? "…" : text.slice(0, lo) + "…";
}

/** Axis-aligned bounds of a segment, for visibility culling of connectors. */
export function segmentBounds(x1: number, y1: number, x2: number, y2: number): WorldRect {
  const x = Math.min(x1, x2);
  const y = Math.min(y1, y2);
  return { x, y, width: Math.abs(x2 - x1) + 1, height: Math.abs(y2 - y1) + 1 };
}
