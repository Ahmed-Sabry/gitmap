import { getCanvasTheme, withAlpha } from "../../theme/canvasTheme";
import type { SceneGeometry } from "../layoutGeometry";
import { getVisibleWorldRect, type ViewportState, type WorldRect } from "../viewport";
import { laneSignal } from "./shared";

const INSET = 6;

export interface MinimapTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
}

/** World → minimap mapping that fits `bounds` centred inside a `width × height` minimap. */
export function getMinimapTransform(bounds: WorldRect, width: number, height: number): MinimapTransform {
  const scale = Math.min(
    (width - INSET * 2) / Math.max(1, bounds.width),
    (height - INSET * 2) / Math.max(1, bounds.height),
  );
  return {
    scale,
    offsetX: (width - bounds.width * scale) / 2 - bounds.x * scale,
    offsetY: (height - bounds.height * scale) / 2 - bounds.y * scale,
  };
}

export function minimapToWorld(t: MinimapTransform, mx: number, my: number) {
  return { x: (mx - t.offsetX) / t.scale, y: (my - t.offsetY) / t.scale };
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
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = theme.surface;
  ctx.fillRect(0, 0, width, height);

  for (const pb of scene.branches) {
    const signal = laneSignal(theme, pb.branch.status);
    ctx.fillStyle =
      pb.branch.status === "MergedAndDeleted" ? withAlpha(signal, 0.45) : withAlpha(signal, 0.85);
    const h = Math.max(1.5, pb.rect.height * t.scale * 0.5);
    ctx.fillRect(
      t.offsetX + pb.rect.x * t.scale,
      t.offsetY + (pb.rect.y + pb.rect.height / 2) * t.scale - h / 2,
      Math.max(2, pb.rect.width * t.scale),
      h,
    );
  }

  // Reticle: clamp to the minimap so it stays visible when panned past the content.
  const vis = getVisibleWorldRect(vp, mainWidth, mainHeight);
  const rx = Math.max(0.5, t.offsetX + vis.x * t.scale);
  const ry = Math.max(0.5, t.offsetY + vis.y * t.scale);
  const rx2 = Math.min(width - 0.5, t.offsetX + (vis.x + vis.width) * t.scale);
  const ry2 = Math.min(height - 0.5, t.offsetY + (vis.y + vis.height) * t.scale);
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
