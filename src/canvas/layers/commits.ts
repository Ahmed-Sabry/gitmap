import { withAlpha } from "../../theme/canvasTheme";
import type { PositionedCommit } from "../layoutGeometry";
import {
  laneSignal,
  spotAlpha,
  spotEmphasis,
  truncateText,
  type LayerContext,
} from "./shared";

export interface CommitMarks {
  selectedCommitSha: string | null;
  hoveredCommitSha: string | null;
}

export type StationKind = "station" | "interchange" | "diamond" | "minor";

/** Which glyph a commit is drawn with. */
export function stationKind(pc: PositionedCommit): StationKind {
  const c = pc.commit;
  if (c.merge_type === "SquashInferred" || c.rebased_hint) return "diamond";
  if (c.merge_type === "SyncBackMerge") return "minor";
  if (c.is_merge) return "interchange";
  return "station";
}

function ring(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
}

function diamond(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r, y);
  ctx.closePath();
}

/**
 * Stations: hollow rings for commits, concentric double rings for merges, diamonds for
 * squash-inferred / rebased commits, and a Signal Vermilion beacon with halo for the selection.
 * Hidden at macro zoom, where corridors carry the picture.
 */
export function drawCommits(lc: LayerContext, marks: CommitMarks) {
  const { ctx, theme, view, scene, spotlight, lod } = lc;
  if (lod === "macro") return;

  const left = view.x - 80;
  const right = view.x + view.width + 80;
  const top = view.y - 60;
  const bottom = view.y + view.height + 60;

  for (const pc of scene.commits) {
    if (pc.x < left || pc.x > right || pc.y < top || pc.y > bottom) continue;

    const sha = pc.commit.sha;
    const selected = marks.selectedCommitSha === sha;
    const hovered = marks.hoveredCommitSha === sha;
    const isHi = spotlight.shas.has(sha);
    const emphasis = spotEmphasis(spotlight, isHi);
    const kind = stationKind(pc);
    const lane = scene.branchById.get(pc.commit.owning_branch_id);
    const signal = lane ? laneSignal(theme, lane.branch.status) : theme.inkSecondary;
    const stroke = pc.commit.merge_type === "SquashInferred" ? theme.signals.squash : signal;

    const base = kind === "minor" ? 4.5 : kind === "diamond" ? 7.5 : 6.5;
    const r = base + (hovered ? 1.5 : 0) + (selected ? 1.5 : 0);

    ctx.save();
    ctx.globalAlpha = spotAlpha(spotlight, isHi || selected);

    if (selected) {
      // Ripple halo
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = withAlpha(theme.accent, 0.45);
      ring(ctx, pc.x, pc.y, r + 5);
      ctx.stroke();
      ctx.strokeStyle = withAlpha(theme.accent, 0.18);
      ring(ctx, pc.x, pc.y, r + 10);
      ctx.stroke();
    }

    if (kind === "diamond") diamond(ctx, pc.x, pc.y, r);
    else ring(ctx, pc.x, pc.y, r);
    ctx.fillStyle = selected ? theme.accent : theme.background;
    ctx.fill();
    ctx.lineWidth = (selected ? 2 : 2) + emphasis * 0.75 + (hovered ? 0.5 : 0);
    ctx.strokeStyle = selected ? theme.background : stroke;
    ctx.stroke();
    if (selected) {
      // Outer keyline so the beacon separates from the track it sits on.
      ctx.lineWidth = 1;
      ctx.strokeStyle = theme.accent;
      if (kind === "diamond") diamond(ctx, pc.x, pc.y, r + 1.5);
      else ring(ctx, pc.x, pc.y, r + 1.5);
      ctx.stroke();
    }

    if (kind === "interchange") {
      ring(ctx, pc.x, pc.y, r * 0.45);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = selected ? theme.background : stroke;
      ctx.stroke();
    }

    if (lod === "micro") {
      const shaLabel =
        pc.commit.merge_type === "SquashInferred"
          ? `${pc.commit.short_sha} · PR`
          : pc.commit.rebased_hint
            ? `${pc.commit.short_sha} · R`
            : pc.commit.short_sha;
      ctx.textAlign = "center";
      ctx.font = `500 9.5px ${theme.fonts.mono}`;
      ctx.fillStyle = selected ? theme.accent : theme.inkMuted;
      ctx.textBaseline = "bottom";
      ctx.fillText(shaLabel, pc.x, pc.y - r - 4);

      ctx.font = `${selected ? 600 : 400} 10.5px ${theme.fonts.sans}`;
      ctx.fillStyle = selected ? theme.ink : theme.inkSecondary;
      ctx.textBaseline = "top";
      ctx.fillText(truncateText(ctx, pc.commit.summary, 128), pc.x, pc.y + r + 5);
      ctx.textAlign = "left";
    }

    ctx.restore();
  }
}
