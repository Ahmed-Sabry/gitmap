import { withAlpha } from "../../theme/canvasTheme";
import type { PositionedBranch } from "../layoutGeometry";
import { rectsIntersect } from "../viewport";
import {
  laneSignal,
  roundRect,
  spotAlpha,
  spotEmphasis,
  truncateText,
  type LayerContext,
} from "./shared";

const RADIUS = 4;
const CAP_PX = 3;
const TRACK_INSET = 18;
const HATCH_STEP = 9;

export interface LaneHover {
  hoveredBranchId: string | null;
}

function isGhost(pb: PositionedBranch) {
  return pb.branch.status === "MergedAndDeleted";
}

/** Corridor bodies: tinted fill (or archival hatch), hairline outline, anchor cap and track. */
export function drawSwimlanes(lc: LayerContext, hover: LaneHover) {
  const { ctx, theme, view, scene, spotlight, px } = lc;
  const dark = theme.mode === "dark";

  for (const pb of scene.branches) {
    if (!rectsIntersect(pb.rect, view)) continue;
    const { x, y, width: w, height: h } = pb.rect;
    const signal = laneSignal(theme, pb.branch.status);
    const ghost = isGhost(pb);
    const isHi = spotlight.branches.has(pb.branch.id);
    const emphasis = spotEmphasis(spotlight, isHi);
    const hovered = hover.hoveredBranchId === pb.branch.id;

    ctx.save();
    ctx.globalAlpha = spotAlpha(spotlight, isHi);

    // Body
    roundRect(ctx, x, y, w, h, RADIUS);
    if (ghost) {
      ctx.save();
      ctx.clip();
      ctx.strokeStyle = withAlpha(signal, dark ? 0.1 : 0.13);
      ctx.lineWidth = px;
      ctx.beginPath();
      for (let d = -h; d < w; d += HATCH_STEP) {
        ctx.moveTo(x + d, y + h);
        ctx.lineTo(x + d + h, y);
      }
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.fillStyle = withAlpha(signal, dark ? 0.065 : 0.075);
      ctx.fill();
    }

    // Outline: hairline; dashed for archival ghosts; signal-tinted on hover / spotlight.
    roundRect(ctx, x, y, w, h, RADIUS);
    ctx.lineWidth = px * (1 + emphasis * 0.5);
    ctx.strokeStyle =
      hovered || emphasis > 0
        ? withAlpha(signal, 0.35 + 0.4 * Math.max(emphasis, hovered ? 0.6 : 0))
        : ghost
          ? withAlpha(signal, 0.45)
          : theme.hairlineStrong;
    if (ghost) ctx.setLineDash([4 * px, 3 * px]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Left anchor cap (constant 3 screen px)
    const capW = Math.min(CAP_PX * px, w / 2);
    ctx.fillStyle = ghost ? withAlpha(signal, 0.6) : signal;
    ctx.beginPath();
    ctx.moveTo(x + RADIUS, y);
    ctx.lineTo(x + capW, y);
    ctx.lineTo(x + capW, y + h);
    ctx.lineTo(x + RADIUS, y + h);
    ctx.arcTo(x, y + h, x, y + h - RADIUS, RADIUS);
    ctx.lineTo(x, y + RADIUS);
    ctx.arcTo(x, y, x + RADIUS, y, RADIUS);
    ctx.closePath();
    ctx.fill();

    // Track
    const cy = y + h / 2;
    ctx.strokeStyle = ghost ? withAlpha(signal, 0.55) : withAlpha(signal, 0.85);
    ctx.lineWidth = 3 + emphasis;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x + TRACK_INSET, cy);
    ctx.lineTo(x + w - TRACK_INSET, cy);
    ctx.stroke();

    ctx.restore();
  }
}

/**
 * Header tabs fused to each corridor's top-left edge, plus collapsed "+N" pills. Drawn after
 * connectors so names stay legible where curves pass over a lane.
 */
export function drawLaneHeaders(lc: LayerContext) {
  const { ctx, theme, view, scene, spotlight, lod, px } = lc;
  const dark = theme.mode === "dark";
  // Tabs keep at least ~9px screen text; at macro zoom the row gap is too thin for a tab, so the
  // name sits inside the corridor instead (see drawInlineLabel).
  const fontSize = Math.max(11, 9 * px);

  for (const pb of scene.branches) {
    if (!rectsIntersect({ ...pb.rect, y: pb.rect.y - 24 }, view)) continue;
    const { x, y, width: w } = pb.rect;
    const signal = laneSignal(theme, pb.branch.status);
    const ghost = isGhost(pb);
    const isHi = spotlight.branches.has(pb.branch.id);

    ctx.save();
    ctx.globalAlpha = spotAlpha(spotlight, isHi);

    if (lod === "macro") {
      drawInlineLabel(lc, pb, signal, ghost);
    } else {
      const name = pb.branch.display_name;
      const count = String(pb.branch.commit_shas.length);
      ctx.font = `600 ${fontSize}px ${theme.fonts.sans}`;
      const nameW = ctx.measureText(name).width;
      ctx.font = `500 ${fontSize - 1}px ${theme.fonts.mono}`;
      const countW = ctx.measureText(count).width;
      const padX = 7;
      const gap = 6;
      const tabH = fontSize + 8;
      const maxTabW = Math.max(24, w - 8);
      const tabW = Math.min(maxTabW, padX * 2 + nameW + gap + countW);
      const tx = x;
      const ty = y - tabH + px; // overlap the outline so tab and lane read as one shape

      // Tab: canvas-coloured base + the lane tint, outlined on three sides.
      ctx.beginPath();
      ctx.moveTo(tx, y);
      ctx.lineTo(tx, ty + RADIUS);
      ctx.arcTo(tx, ty, tx + RADIUS, ty, RADIUS);
      ctx.lineTo(tx + tabW - RADIUS, ty);
      ctx.arcTo(tx + tabW, ty, tx + tabW, ty + RADIUS, RADIUS);
      ctx.lineTo(tx + tabW, y);
      ctx.fillStyle = theme.background;
      ctx.fill();
      if (!ghost) {
        ctx.fillStyle = withAlpha(signal, dark ? 0.065 : 0.075);
        ctx.fill();
      }
      ctx.strokeStyle = ghost ? withAlpha(signal, 0.45) : theme.hairlineStrong;
      ctx.lineWidth = px;
      if (ghost) ctx.setLineDash([4 * px, 3 * px]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Cap continues up the tab's left edge.
      ctx.fillStyle = ghost ? withAlpha(signal, 0.6) : signal;
      ctx.fillRect(tx, ty + RADIUS, Math.min(CAP_PX * px, tabW / 2), y - ty - RADIUS + px);

      const textY = ty + tabH / 2 + px;
      ctx.textBaseline = "middle";
      const availName = tabW - padX * 2 - gap - countW;
      const showCount = availName > 18;
      ctx.font = `600 ${fontSize}px ${theme.fonts.sans}`;
      ctx.fillStyle = ghost ? theme.inkSecondary : theme.ink;
      ctx.fillText(
        truncateText(ctx, name, showCount ? availName : tabW - padX * 2),
        tx + padX,
        textY,
      );
      if (showCount) {
        ctx.font = `500 ${fontSize - 1}px ${theme.fonts.mono}`;
        ctx.fillStyle = theme.inkMuted;
        ctx.textAlign = "right";
        ctx.fillText(count, tx + tabW - padX, textY);
        ctx.textAlign = "left";
      }
    }

    if (pb.collapsedPillPos && pb.collapsedCount > 0) {
      const { x: cx, y: cy } = pb.collapsedPillPos;
      roundRect(ctx, cx - 22, cy - 9, 44, 18, 4);
      ctx.fillStyle = theme.background;
      ctx.fill();
      ctx.strokeStyle = withAlpha(signal, 0.7);
      ctx.lineWidth = Math.max(px, 1);
      ctx.stroke();
      ctx.fillStyle = theme.inkSecondary;
      ctx.font = `500 10px ${theme.fonts.mono}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`+${pb.collapsedCount}`, cx, cy + 0.5);
      ctx.textAlign = "left";
    }

    ctx.restore();
  }
}

/** Macro-zoom label: a chip just right of the anchor cap, sized in screen pixels. */
function drawInlineLabel(lc: LayerContext, pb: PositionedBranch, signal: string, ghost: boolean) {
  const { ctx, theme, px } = lc;
  const { x, y, width: w, height: h } = pb.rect;
  const laneScreenH = h / px;
  if (laneScreenH < 12) return;

  const font = Math.min(11, laneScreenH - 5) * px;
  const padX = 5 * px;
  const chipH = font + 4 * px;
  const left = x + (CAP_PX + 3) * px;
  ctx.font = `600 ${font}px ${theme.fonts.sans}`;
  const text = truncateText(ctx, pb.branch.display_name, w - (left - x) - padX * 2 - 2 * px);
  if (!text || text === "…") return;
  const chipW = ctx.measureText(text).width + padX * 2;

  roundRect(ctx, left, y + h / 2 - chipH / 2, chipW, chipH, 3 * px);
  ctx.fillStyle = theme.background;
  ctx.fill();
  ctx.strokeStyle = withAlpha(signal, 0.5);
  ctx.lineWidth = px;
  ctx.stroke();
  ctx.fillStyle = ghost ? theme.inkSecondary : theme.ink;
  ctx.textBaseline = "middle";
  ctx.fillText(text, left + padX, y + h / 2 + 0.5 * px);
}
