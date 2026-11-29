import type { BranchStatus, LineageInfo } from "../types/gitmap";
import {
  getLodLevel,
  type PositionedBranch,
  type PositionedCommit,
  type SceneGeometry,
} from "./layoutGeometry";
import { getVisibleWorldRect, rectsIntersect, type ViewportState } from "./viewport";

export interface RenderOptions {
  theme: "dark" | "light";
  selectedCommitSha: string | null;
  hoveredCommitSha: string | null;
  hoveredBranchId: string | null;
  lineage: LineageInfo | null;
}

interface ThemePalette {
  bg: string;
  gridDot: string;
  trunkFill: string;
  trunkStroke: string;
  trunkText: string;
  mergedFill: string;
  mergedStroke: string;
  mergedText: string;
  activeFill: string;
  activeStroke: string;
  activeText: string;
  staleFill: string;
  staleStroke: string;
  staleText: string;
  commitText: string;
  mutedText: string;
  forkLine: string;
  mergeLine: string;
  syncLine: string;
  squashLine: string;
  spotlightColor: string;
  spotlightGlow: string;
}

const DARK_PALETTE: ThemePalette = {
  bg: "#090d16",
  gridDot: "rgba(148, 163, 184, 0.08)",
  trunkFill: "rgba(51, 65, 110, 0.28)",
  trunkStroke: "rgba(129, 140, 248, 0.55)",
  trunkText: "#c7d2fe",
  mergedFill: "rgba(16, 185, 129, 0.14)",
  mergedStroke: "rgba(52, 211, 153, 0.45)",
  mergedText: "#a7f3d0",
  activeFill: "rgba(245, 158, 11, 0.14)",
  activeStroke: "rgba(251, 191, 36, 0.50)",
  activeText: "#fde68a",
  staleFill: "rgba(100, 116, 139, 0.12)",
  staleStroke: "rgba(148, 163, 184, 0.30)",
  staleText: "#94a3b8",
  commitText: "#e2e8f0",
  mutedText: "#94a3b8",
  forkLine: "rgba(148, 163, 184, 0.55)",
  mergeLine: "rgba(52, 211, 153, 0.70)",
  syncLine: "rgba(148, 163, 184, 0.38)",
  squashLine: "rgba(168, 85, 247, 0.65)",
  spotlightColor: "#38bdf8",
  spotlightGlow: "#fbbf24",
};

const LIGHT_PALETTE: ThemePalette = {
  bg: "#f8fafc",
  gridDot: "rgba(15, 23, 42, 0.07)",
  trunkFill: "rgba(99, 102, 241, 0.10)",
  trunkStroke: "rgba(79, 70, 229, 0.45)",
  trunkText: "#312e81",
  mergedFill: "rgba(16, 185, 129, 0.11)",
  mergedStroke: "rgba(5, 150, 105, 0.45)",
  mergedText: "#065f46",
  activeFill: "rgba(245, 158, 11, 0.13)",
  activeStroke: "rgba(217, 119, 6, 0.50)",
  activeText: "#78350f",
  staleFill: "rgba(148, 163, 184, 0.14)",
  staleStroke: "rgba(100, 116, 139, 0.35)",
  staleText: "#475569",
  commitText: "#0f172a",
  mutedText: "#64748b",
  forkLine: "rgba(100, 116, 139, 0.65)",
  mergeLine: "rgba(5, 150, 105, 0.75)",
  syncLine: "rgba(100, 116, 139, 0.42)",
  squashLine: "rgba(147, 51, 234, 0.65)",
  spotlightColor: "#0284c7",
  spotlightGlow: "#d97706",
};

function branchColors(status: BranchStatus, p: ThemePalette) {
  switch (status) {
    case "Trunk":
      return { fill: p.trunkFill, stroke: p.trunkStroke, text: p.trunkText };
    case "Merged":
    case "MergedAndDeleted":
    case "Pulled":
      return { fill: p.mergedFill, stroke: p.mergedStroke, text: p.mergedText };
    case "Active":
      return { fill: p.activeFill, stroke: p.activeStroke, text: p.activeText };
    case "Stale":
      return { fill: p.staleFill, stroke: p.staleStroke, text: p.staleText };
  }
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawBezierConnector(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  arrow: boolean,
) {
  const dx = Math.max(28, Math.abs(x2 - x1) * 0.45);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.bezierCurveTo(x1 + dx, y1, x2 - dx, y2, x2, y2);
  ctx.stroke();

  if (arrow) {
    const angle = Math.atan2(y2 - y1, Math.max(12, x2 - (x2 - dx)));
    const headLen = 7;
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(
      x2 - headLen * Math.cos(angle - Math.PI / 6),
      y2 - headLen * Math.sin(angle - Math.PI / 6),
    );
    ctx.lineTo(
      x2 - headLen * Math.cos(angle + Math.PI / 6),
      y2 - headLen * Math.sin(angle + Math.PI / 6),
    );
    ctx.closePath();
    ctx.fill();
  }
}

function truncateText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(text.slice(0, mid) + "…").width <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo <= 1 ? "…" : text.slice(0, lo) + "…";
}

export function renderScene(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  dpr: number,
  vp: ViewportState,
  scene: SceneGeometry,
  opts: RenderOptions,
) {
  const p = opts.theme === "dark" ? DARK_PALETTE : LIGHT_PALETTE;
  const lod = getLodLevel(vp.zoom);
  const visRect = getVisibleWorldRect(vp, width, height);

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, width, height);

  ctx.translate(vp.panX, vp.panY);
  ctx.scale(vp.zoom, vp.zoom);

  // Subtle background dot grid in world space
  if (vp.zoom >= 0.35) {
    const step = 48;
    const startX = Math.floor(visRect.x / step) * step;
    const startY = Math.floor(visRect.y / step) * step;
    ctx.fillStyle = p.gridDot;
    for (let gx = startX; gx < visRect.x + visRect.width; gx += step) {
      for (let gy = startY; gy < visRect.y + visRect.height; gy += step) {
        ctx.fillRect(gx - 1, gy - 1, 2, 2);
      }
    }
  }

  const spotlightActive = !!opts.lineage;
  const hiShas = new Set(opts.lineage?.highlight_shas ?? []);
  const hiBranches = new Set(opts.lineage?.highlight_branch_ids ?? []);
  const hiEdges = new Set(opts.lineage?.highlight_edge_ids ?? []);

  // 1. Draw branch swimlane containers
  for (const pb of scene.branches) {
    if (!rectsIntersect(pb.rect, visRect)) continue;
    const isHi = !spotlightActive || hiBranches.has(pb.branch.id);
    const isHovered = opts.hoveredBranchId === pb.branch.id;
    const colors = branchColors(pb.branch.status, p);

    ctx.save();
    ctx.globalAlpha = isHi ? 1 : 0.2;
    roundRect(ctx, pb.rect.x, pb.rect.y, pb.rect.width, pb.rect.height, 12);
    ctx.fillStyle = colors.fill;
    ctx.fill();
    ctx.lineWidth = isHovered || (spotlightActive && isHi) ? 2 : 1.2;
    ctx.strokeStyle =
      spotlightActive && isHi ? opts.theme === "dark" ? p.spotlightColor : p.spotlightColor : colors.stroke;
    ctx.stroke();

    // Branch title pill at top-left of container
    const label =
      pb.branch.status === "MergedAndDeleted"
        ? `${pb.branch.display_name} (Deleted)`
        : pb.branch.display_name;
    const fontSize = lod === "macro" ? 13 : 11;
    ctx.font = `600 ${fontSize}px Inter, system-ui, sans-serif`;
    const labelText =
      lod === "macro"
        ? `${label} · ${pb.branch.commit_shas.length}`
        : label;
    const textW = Math.min(pb.rect.width - 16, ctx.measureText(labelText).width + 14);
    const pillH = lod === "macro" ? 24 : 20;
    roundRect(ctx, pb.rect.x + 8, pb.rect.y - pillH / 2, textW, pillH, 6);
    ctx.fillStyle = p.bg;
    ctx.fill();
    ctx.strokeStyle = colors.stroke;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = colors.text;
    ctx.textBaseline = "middle";
    ctx.fillText(
      truncateText(ctx, labelText, textW - 10),
      pb.rect.x + 14,
      pb.rect.y,
    );

    // Spine line inside container
    const cy = pb.rect.y + pb.rect.height / 2;
    ctx.strokeStyle = colors.stroke;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(pb.rect.x + 18, cy);
    ctx.lineTo(pb.rect.x + pb.rect.width - 18, cy);
    ctx.stroke();

    // Collapsed linear commits pill
    if (pb.collapsedPillPos && pb.collapsedCount > 0) {
      const px = pb.collapsedPillPos.x;
      const py = pb.collapsedPillPos.y;
      roundRect(ctx, px - 24, py - 11, 48, 22, 11);
      ctx.fillStyle = p.bg;
      ctx.fill();
      ctx.strokeStyle = colors.stroke;
      ctx.stroke();
      ctx.fillStyle = colors.text;
      ctx.font = "600 10px Inter, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`+${pb.collapsedCount}`, px, py + 0.5);
      ctx.textAlign = "left";
    }
    ctx.restore();
  }

  // 2. Draw fork curves (parent base commit -> child container start)
  for (const pb of scene.branches) {
    if (!pb.branch.fork_commit_sha) continue;
    const forkNode = scene.commitBySha.get(pb.branch.fork_commit_sha);
    if (!forkNode) continue;
    const targetX = pb.rect.x + 12;
    const targetY = pb.rect.y + pb.rect.height / 2;

    const minX = Math.min(forkNode.x, targetX);
    const maxX = Math.max(forkNode.x, targetX);
    const minY = Math.min(forkNode.y, targetY);
    const maxY = Math.max(forkNode.y, targetY);
    if (
      !rectsIntersect(
        { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 },
        visRect,
      )
    ) {
      continue;
    }

    const isHi =
      !spotlightActive ||
      (hiBranches.has(pb.branch.id) && hiShas.has(forkNode.commit.sha));
    ctx.save();
    ctx.globalAlpha = isHi ? 1 : 0.18;
    ctx.strokeStyle = spotlightActive && isHi ? p.spotlightColor : p.forkLine;
    ctx.lineWidth = spotlightActive && isHi ? 2.4 : 1.6;
    drawBezierConnector(ctx, forkNode.x, forkNode.y, targetX, targetY, false);
    ctx.restore();
  }

  // 3. Draw merge edges
  for (const edge of scene.edges) {
    const src = scene.commitBySha.get(edge.source_tip_sha);
    const dst = scene.commitBySha.get(edge.merge_commit_sha);
    if (!src || !dst) continue;

    const minX = Math.min(src.x, dst.x);
    const maxX = Math.max(src.x, dst.x);
    const minY = Math.min(src.y, dst.y);
    const maxY = Math.max(src.y, dst.y);
    if (
      !rectsIntersect(
        { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 },
        visRect,
      )
    ) {
      continue;
    }

    const isHi = !spotlightActive || hiEdges.has(edge.id);
    ctx.save();
    ctx.globalAlpha = isHi ? 1 : 0.16;

    if (edge.merge_type === "SyncBackMerge") {
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = spotlightActive && isHi ? p.spotlightColor : p.syncLine;
      ctx.fillStyle = ctx.strokeStyle;
    } else if (edge.is_inferred || edge.merge_type === "SquashInferred") {
      ctx.setLineDash([2, 4]);
      ctx.strokeStyle = spotlightActive && isHi ? p.spotlightGlow : p.squashLine;
      ctx.fillStyle = ctx.strokeStyle;
    } else {
      ctx.strokeStyle = spotlightActive && isHi ? p.spotlightGlow : p.mergeLine;
      ctx.fillStyle = ctx.strokeStyle;
    }

    ctx.lineWidth = spotlightActive && isHi ? 2.5 : 1.8;
    drawBezierConnector(ctx, src.x, src.y, dst.x, dst.y - 4, true);
    ctx.restore();
  }

  // 4. Draw commit nodes (Mid & Micro LOD)
  if (lod !== "macro") {
    for (const pc of scene.commits) {
      if (
        pc.x < visRect.x - 80 ||
        pc.x > visRect.x + visRect.width + 80 ||
        pc.y < visRect.y - 60 ||
        pc.y > visRect.y + visRect.height + 60
      ) {
        continue;
      }

      const isSelected = opts.selectedCommitSha === pc.commit.sha;
      const isHovered = opts.hoveredCommitSha === pc.commit.sha;
      const isHi = !spotlightActive || hiShas.has(pc.commit.sha);
      const isSyncSmall = pc.commit.merge_type === "SyncBackMerge";

      ctx.save();
      ctx.globalAlpha = isHi ? 1 : 0.2;

      const r = isSelected ? 9 : isHovered ? 8.5 : isSyncSmall ? 5 : 7;

      if (isSelected) {
        ctx.beginPath();
        ctx.arc(pc.x, pc.y, r + 5, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(56, 189, 248, 0.25)";
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(pc.x, pc.y, r, 0, Math.PI * 2);
      if (isSelected) {
        ctx.fillStyle = p.spotlightColor;
      } else if (pc.commit.merge_type === "SquashInferred") {
        ctx.fillStyle = "#a855f7";
      } else if (pc.commit.is_merge) {
        ctx.fillStyle = p.mergeLine;
      } else {
        ctx.fillStyle = opts.theme === "dark" ? "#0f172a" : "#ffffff";
      }
      ctx.fill();
      ctx.lineWidth = isSelected ? 2.5 : 2;
      ctx.strokeStyle = isSelected
        ? "#ffffff"
        : spotlightActive && isHi
          ? p.spotlightGlow
          : "#38bdf8";
      ctx.stroke();

      if (lod === "micro") {
        // Short SHA above node
        ctx.font = "600 10px ui-monospace, SFMono-Regular, monospace";
        ctx.fillStyle = p.mutedText;
        ctx.textAlign = "center";
        ctx.textBaseline = "bottom";
        const badge =
          pc.commit.merge_type === "SquashInferred"
            ? `${pc.commit.short_sha} · PR`
            : pc.commit.rebased_hint
              ? `${pc.commit.short_sha} · R`
              : pc.commit.short_sha;
        ctx.fillText(badge, pc.x, pc.y - r - 3);

        // Summary below node
        ctx.font = "500 10.5px Inter, system-ui, sans-serif";
        ctx.fillStyle = p.commitText;
        ctx.textBaseline = "top";
        ctx.fillText(
          truncateText(ctx, pc.commit.summary, 128),
          pc.x,
          pc.y + r + 4,
        );
        ctx.textAlign = "left";
      }
      ctx.restore();
    }
  }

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
  const p = theme === "dark" ? DARK_PALETTE : LIGHT_PALETTE;
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.fillStyle = theme === "dark" ? "rgba(15, 23, 42, 0.9)" : "rgba(241, 245, 249, 0.92)";
  ctx.fillRect(0, 0, width, height);

  const bounds = scene.worldBounds;
  const scale = Math.min(
    (width - 12) / Math.max(1, bounds.width),
    (height - 12) / Math.max(1, bounds.height),
  );
  const offsetX = (width - bounds.width * scale) / 2;
  const offsetY = (height - bounds.height * scale) / 2;

  for (const pb of scene.branches) {
    const colors = branchColors(pb.branch.status, p);
    ctx.fillStyle = colors.stroke;
    ctx.fillRect(
      offsetX + pb.rect.x * scale,
      offsetY + pb.rect.y * scale,
      Math.max(3, pb.rect.width * scale),
      Math.max(2, pb.rect.height * scale),
    );
  }

  // Viewport indicator box
  const vis = getVisibleWorldRect(vp, mainWidth, mainHeight);
  ctx.strokeStyle = p.spotlightColor;
  ctx.lineWidth = 1.5;
  ctx.fillStyle = "rgba(56, 189, 248, 0.12)";
  const vx = offsetX + vis.x * scale;
  const vy = offsetY + vis.y * scale;
  const vw = vis.width * scale;
  const vh = vis.height * scale;
  ctx.fillRect(vx, vy, vw, vh);
  ctx.strokeRect(vx, vy, vw, vh);
  ctx.restore();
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
