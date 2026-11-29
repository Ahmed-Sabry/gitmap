import { withAlpha, type CanvasTheme } from "../../theme/canvasTheme";
import { colToX, type SceneGeometry } from "../layoutGeometry";
import { computeTimeTicks, type TimeTickResult } from "../timeTicks";
import type { ViewportState } from "../viewport";

export const RULER_HEIGHT = 24;
const LABEL_FONT = 10;
const CONTEXT_PAD = 8;

/** Ticks for the current view, leaving room for the pinned context label. */
export function layoutRuler(
  ctx: CanvasRenderingContext2D,
  theme: CanvasTheme,
  vp: ViewportState,
  width: number,
  scene: SceneGeometry,
): TimeTickResult & { contextWidth: number } {
  const colToScreenX = (col: number) => vp.panX + colToX(col) * vp.zoom;
  // Measure against a provisional context so the first real tick never sits under it.
  const probe = computeTimeTicks(scene.columnTimes, { colToScreenX, viewWidth: width });
  ctx.font = `600 ${LABEL_FONT + 0.5}px ${theme.fonts.sans}`;
  const contextWidth = probe.context ? ctx.measureText(probe.context).width + CONTEXT_PAD * 2 + 6 : 0;
  const result = computeTimeTicks(scene.columnTimes, {
    colToScreenX,
    viewWidth: width,
    leftReserve: contextWidth,
  });
  return { ...result, contextWidth };
}

/** Faint full-height coordinate guidelines, drawn in screen space beneath the map. */
export function drawTimeGuides(
  ctx: CanvasRenderingContext2D,
  theme: CanvasTheme,
  ruler: TimeTickResult,
  height: number,
) {
  for (const t of ruler.ticks) {
    const x = Math.round(t.x) + 0.5;
    ctx.strokeStyle = withAlpha(theme.ink, t.major ? 0.08 : 0.04);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, RULER_HEIGHT);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
}

/** The pinned 24px ruler band along the top edge, drawn last in screen space. */
export function drawTimeRuler(
  ctx: CanvasRenderingContext2D,
  theme: CanvasTheme,
  ruler: TimeTickResult & { contextWidth: number },
  width: number,
) {
  ctx.fillStyle = withAlpha(theme.surface, 0.94);
  ctx.fillRect(0, 0, width, RULER_HEIGHT);
  ctx.fillStyle = theme.hairlineStrong;
  ctx.fillRect(0, RULER_HEIGHT - 1, width, 1);

  ctx.textBaseline = "middle";
  ctx.font = `500 ${LABEL_FONT}px ${theme.fonts.mono}`;
  for (const t of ruler.ticks) {
    const x = Math.round(t.x) + 0.5;
    const tick = t.major ? 9 : 5;
    ctx.strokeStyle = t.major ? theme.inkSecondary : theme.inkMuted;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, RULER_HEIGHT - tick);
    ctx.lineTo(x, RULER_HEIGHT - 1);
    ctx.stroke();

    const label = t.label;
    if (x + 4 + ctx.measureText(label).width > width - 4) continue;
    ctx.fillStyle = t.major ? theme.inkSecondary : theme.inkMuted;
    ctx.fillText(label, x + 4, RULER_HEIGHT / 2 - 1);
  }

  if (ruler.context) {
    ctx.fillStyle = theme.surface;
    ctx.fillRect(0, 0, ruler.contextWidth, RULER_HEIGHT - 1);
    ctx.fillStyle = theme.hairlineStrong;
    ctx.fillRect(ruler.contextWidth, 5, 1, RULER_HEIGHT - 10);
    ctx.font = `600 ${LABEL_FONT + 0.5}px ${theme.fonts.sans}`;
    ctx.fillStyle = theme.ink;
    ctx.fillText(ruler.context, CONTEXT_PAD, RULER_HEIGHT / 2 - 1);
  }
}
