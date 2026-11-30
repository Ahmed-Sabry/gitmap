import { getCanvasTheme, withAlpha, type CanvasTheme } from "../../theme/canvasTheme";
import type { SceneGeometry } from "../layoutGeometry";
import { getVisibleWorldRect, type ViewportState, type WorldRect } from "../viewport";
import { laneSignal } from "./shared";

const INSET = 6;
/** Smallest reticle side, in minimap pixels. */
const MIN_RETICLE = 8;

export interface MinimapTransform {
  scaleX: number;
  scaleY: number;
  offsetX: number;
  offsetY: number;
}

/**
 * World → minimap mapping that fits `bounds` inside a `width × height` minimap. A history is
 * usually far wider than tall (synapse: ~350×), so each axis gets its own scale whenever a
 * single one would flatten the lanes into a line; a map of normal proportions keeps one scale.
 */
export function getMinimapTransform(bounds: WorldRect, width: number, height: number): MinimapTransform {
  const sx = (width - INSET * 2) / Math.max(1, bounds.width);
  const sy = (height - INSET * 2) / Math.max(1, bounds.height);
  const uniform = Math.min(sx, sy);
  const flattened = Math.max(sx, sy) / uniform > MAX_UNIFORM_STRETCH;
  const scaleX = flattened ? sx : uniform;
  const scaleY = flattened ? sy : uniform;
  return {
    scaleX,
    scaleY,
    offsetX: (width - bounds.width * scaleX) / 2 - bounds.x * scaleX,
    offsetY: (height - bounds.height * scaleY) / 2 - bounds.y * scaleY,
  };
}

/** Up to this aspect mismatch the minimap keeps the map's proportions. */
const MAX_UNIFORM_STRETCH = 3;

export function minimapToWorld(t: MinimapTransform, mx: number, my: number) {
  return { x: (mx - t.offsetX) / t.scaleX, y: (my - t.offsetY) / t.scaleY };
}

/** The minimap's lanes, drawn once per scene, theme and size. */
const laneLayers = new WeakMap<SceneGeometry, { key: string; layer: HTMLCanvasElement }>();

function drawLanes(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  scene: SceneGeometry,
  t: MinimapTransform,
  theme: CanvasTheme,
) {
  ctx.fillStyle = theme.surface;
  ctx.fillRect(0, 0, width, height);
  // Deleted branches first and faint, so live lanes and trunks stay on top.
  const order = [...scene.branches].sort(
    (a, b) => Number(b.branch.status === "MergedAndDeleted") - Number(a.branch.status === "MergedAndDeleted"),
  );
  for (const pb of order) {
    const signal = laneSignal(theme, pb.branch.status);
    ctx.fillStyle =
      pb.branch.status === "MergedAndDeleted" ? withAlpha(signal, 0.35) : withAlpha(signal, 0.85);
    const h = Math.max(pb.branch.kind === "Trunk" ? 2 : 1, Math.min(3, pb.rect.height * t.scaleY * 0.5));
    ctx.fillRect(
      t.offsetX + pb.rect.x * t.scaleX,
      t.offsetY + (pb.rect.y + pb.rect.height / 2) * t.scaleY - h / 2,
      Math.max(1, pb.rect.width * t.scaleX),
      h,
    );
  }
}

/** Theme-synced overview: corridors as signal bars, the viewport as a vermilion reticle. */
export function drawMinimap(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  dpr: number,
  vp: ViewportState,
  mainWidth: number,
  mainHeight: number,
  scene: SceneGeometry,
  mode: "dark" | "light",
) {
  const theme = getCanvasTheme(mode);
  const t = getMinimapTransform(scene.worldBounds, width, height);

  ctx.save();
  ctx.clearRect(0, 0, width * dpr, height * dpr);
  // The lanes only change with the scene, theme or size; panning redraws just the reticle.
  const key = `${mode}|${width}|${height}|${dpr}`;
  let cached = laneLayers.get(scene);
  if (!cached || cached.key !== key) {
    const layer = typeof document === "undefined" ? null : document.createElement("canvas");
    if (layer) {
      layer.width = Math.floor(width * dpr);
      layer.height = Math.floor(height * dpr);
      const lctx = layer.getContext("2d");
      if (lctx) {
        lctx.scale(dpr, dpr);
        drawLanes(lctx, width, height, scene, t, theme);
      }
      cached = { key, layer };
      laneLayers.set(scene, cached);
    }
  }
  if (cached) ctx.drawImage(cached.layer, 0, 0);
  ctx.scale(dpr, dpr);
  if (!cached) drawLanes(ctx, width, height, scene, t, theme);

  // Reticle: clamp to the minimap so it stays visible when panned past the content, and keep it
  // big enough to find when the view is a sliver of a long history.
  const vis = getVisibleWorldRect(vp, mainWidth, mainHeight);
  let rx = Math.max(0.5, t.offsetX + vis.x * t.scaleX);
  let ry = Math.max(0.5, t.offsetY + vis.y * t.scaleY);
  let rx2 = Math.min(width - 0.5, t.offsetX + (vis.x + vis.width) * t.scaleX);
  let ry2 = Math.min(height - 0.5, t.offsetY + (vis.y + vis.height) * t.scaleY);
  const grow = (a: number, b: number, min: number, limit: number): [number, number] => {
    if (b - a >= min) return [a, b];
    const mid = Math.min(Math.max((a + b) / 2, min / 2 + 0.5), limit - min / 2 - 0.5);
    return [mid - min / 2, mid + min / 2];
  };
  [rx, rx2] = grow(rx, rx2, MIN_RETICLE, width);
  [ry, ry2] = grow(ry, ry2, MIN_RETICLE, height);
  if (rx2 > rx && ry2 > ry) {
    const rw = rx2 - rx;
    const rh = ry2 - ry;
    ctx.fillStyle = withAlpha(theme.accent, 0.08);
    ctx.fillRect(rx, ry, rw, rh);
    ctx.strokeStyle = withAlpha(theme.accent, 0.55);
    ctx.lineWidth = 1;
    ctx.strokeRect(Math.round(rx) + 0.5, Math.round(ry) + 0.5, Math.round(rw) - 1, Math.round(rh) - 1);

    // Corner ticks
    const k = Math.min(6, rw / 3, rh / 3);
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (const [cx, cy, sx, sy] of [
      [rx, ry, 1, 1],
      [rx2, ry, -1, 1],
      [rx, ry2, 1, -1],
      [rx2, ry2, -1, -1],
    ] as const) {
      ctx.moveTo(cx, cy + sy * k);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx + sx * k, cy);
    }
    ctx.stroke();
  }

  ctx.restore();
}
