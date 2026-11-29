import type { LayerContext } from "./shared";

const STEP = 48;
const MAJOR_EVERY = 4;

/**
 * Architectural drafting grid in world space: fine dots every step, small crosshair ticks on
 * every major line. Zoomed out, the dots drop away and only (sparser) crosshairs remain.
 */
export function drawGrid({ ctx, theme, vp, view, px }: LayerContext) {
  if (vp.zoom < 0.22) return;

  const showDots = vp.zoom >= 0.5;
  const major = STEP * (vp.zoom < 0.35 ? MAJOR_EVERY * 2 : MAJOR_EVERY);

  if (showDots) {
    const dot = 1.5 * px;
    const x0 = Math.floor(view.x / STEP) * STEP;
    const y0 = Math.floor(view.y / STEP) * STEP;
    ctx.fillStyle = theme.grid.dot;
    for (let gx = x0; gx < view.x + view.width; gx += STEP) {
      for (let gy = y0; gy < view.y + view.height; gy += STEP) {
        if (gx % major === 0 && gy % major === 0) continue;
        ctx.fillRect(gx - dot / 2, gy - dot / 2, dot, dot);
      }
    }
  }

  const arm = 4 * px;
  const x0 = Math.floor(view.x / major) * major;
  const y0 = Math.floor(view.y / major) * major;
  ctx.strokeStyle = theme.grid.major;
  ctx.lineWidth = px;
  ctx.beginPath();
  for (let gx = x0; gx < view.x + view.width; gx += major) {
    for (let gy = y0; gy < view.y + view.height; gy += major) {
      ctx.moveTo(gx - arm, gy);
      ctx.lineTo(gx + arm, gy);
      ctx.moveTo(gx, gy - arm);
      ctx.lineTo(gx, gy + arm);
    }
  }
  ctx.stroke();
}
