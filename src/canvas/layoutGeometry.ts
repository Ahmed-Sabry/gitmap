import type {
  BranchContainer,
  CommitNode,
  DeclutterFilters,
  GraphPayload,
  MergeEdge,
} from "../types/gitmap";
import { columnTimes, type ColumnTime } from "./timeTicks";
import type { WorldRect } from "./viewport";

export const COL_WIDTH = 152;
export const ROW_HEIGHT = 96;
export const LANE_HEIGHT = 56;
export const LANE_PAD_X = 38;
export const WORLD_PAD_X = 80;
export const WORLD_PAD_Y = 72;
/** Below this zoom the map draws its overview: lanes as lines, links as hairlines. */
export const OVERVIEW_ZOOM = 0.12;

export interface PositionedBranch {
  branch: BranchContainer;
  rect: WorldRect;
  collapsedCount: number;
  collapsedPillPos: { x: number; y: number } | null;
  /**
   * Where the next lane in the same row starts (world x), or Infinity. A short lane's name may
   * run past its own end up to here instead of being cut to a few letters.
   */
  labelLimitX: number;
}

export interface PositionedCommit {
  commit: CommitNode;
  x: number;
  y: number;
}

export interface SceneGeometry {
  branches: PositionedBranch[];
  branchById: Map<string, PositionedBranch>;
  commits: PositionedCommit[];
  commitBySha: Map<string, PositionedCommit>;
  edges: MergeEdge[];
  worldBounds: WorldRect;
  /** One representative timestamp per occupied column, for the time ruler. */
  columnTimes: ColumnTime[];
}

/**
 * Level of detail. Overview: the whole history's shape (lanes as lines, the names that fit);
 * macro: lanes with names; mid: commits; micro: commit messages.
 */
export function getLodLevel(zoom: number): "overview" | "macro" | "mid" | "micro" {
  if (zoom < OVERVIEW_ZOOM) return "overview";
  if (zoom < 0.45) return "macro";
  if (zoom < 0.8) return "mid";
  return "micro";
}

export function colToX(col: number): number {
  return WORLD_PAD_X + col * COL_WIDTH;
}

export function rowToY(row: number): number {
  return WORLD_PAD_Y + row * ROW_HEIGHT;
}

export function buildSceneGeometry(
  graph: GraphPayload | null,
  filters: DeclutterFilters,
  selectedCommitSha: string | null,
  expandedBranchIds: Record<string, boolean>,
): SceneGeometry {
  const branchById = new Map<string, PositionedBranch>();
  const commitBySha = new Map<string, PositionedCommit>();

  if (!graph || graph.branches.length === 0) {
    return {
      branches: [],
      branchById,
      commits: [],
      commitBySha,
      edges: [],
      worldBounds: { x: 0, y: 0, width: 800, height: 500 },
      columnTimes: [],
    };
  }

  const visibleBranches = graph.branches.filter(
    (b) => !(filters.hideStale && b.status === "Stale"),
  );
  const visibleBranchIds = new Set(visibleBranches.map((b) => b.id));

  const commits: PositionedCommit[] = [];
  const rawCommitMap = new Map<string, CommitNode>();
  for (const c of graph.commits) {
    rawCommitMap.set(c.sha, c);
  }

  const branches: PositionedBranch[] = [];
  let maxX = 0;
  let maxY = 0;

  for (const branch of visibleBranches) {
    const startX = colToX(branch.start_col) - LANE_PAD_X;
    const endX = colToX(branch.end_col) + LANE_PAD_X;
    const cy = rowToY(branch.swimlane_row);
    const rect: WorldRect = {
      x: startX,
      y: cy - LANE_HEIGHT / 2,
      width: Math.max(96, endX - startX),
      height: LANE_HEIGHT,
    };
    maxX = Math.max(maxX, rect.x + rect.width + WORLD_PAD_X);
    maxY = Math.max(maxY, rect.y + rect.height + WORLD_PAD_Y);

    const isExpanded = !!expandedBranchIds[branch.id];
    const shouldCollapse =
      filters.groupLinear &&
      !isExpanded &&
      branch.kind !== "Trunk" &&
      branch.commit_shas.length > 3;

    let collapsedCount = 0;
    let collapsedPillPos: { x: number; y: number } | null = null;

    if (shouldCollapse) {
      const firstSha = branch.commit_shas[0];
      const lastSha = branch.commit_shas[branch.commit_shas.length - 1];
      const kept = new Set<string>([firstSha, lastSha]);
      if (selectedCommitSha && branch.commit_shas.includes(selectedCommitSha)) {
        kept.add(selectedCommitSha);
      }
      collapsedCount = branch.commit_shas.length - kept.size;

      for (const sha of branch.commit_shas) {
        const c = rawCommitMap.get(sha);
        if (!c) continue;
        if (kept.has(sha)) {
          const pc = { commit: c, x: colToX(c.column), y: cy };
          commits.push(pc);
          commitBySha.set(c.sha, pc);
        }
      }
      if (collapsedCount > 0) {
        collapsedPillPos = {
          x: (colToX(branch.start_col) + colToX(branch.end_col)) / 2,
          y: cy,
        };
      }
    } else {
      for (const sha of branch.commit_shas) {
        const c = rawCommitMap.get(sha);
        if (!c) continue;
        const pc = { commit: c, x: colToX(c.column), y: cy };
        commits.push(pc);
        commitBySha.set(c.sha, pc);
      }
    }

    const pb: PositionedBranch = {
      branch,
      rect,
      collapsedCount,
      collapsedPillPos,
      labelLimitX: Infinity,
    };
    branches.push(pb);
    branchById.set(branch.id, pb);
  }

  // Lanes sharing a row, left to right: each one's name may extend up to the next one.
  const rows = new Map<number, PositionedBranch[]>();
  for (const pb of branches) {
    const row = rows.get(pb.rect.y);
    if (row) row.push(pb);
    else rows.set(pb.rect.y, [pb]);
  }
  for (const row of rows.values()) {
    row.sort((a, b) => a.rect.x - b.rect.x);
    for (let i = 0; i + 1 < row.length; i++) row[i].labelLimitX = row[i + 1].rect.x;
  }

  const edges = graph.edges.filter((e) => {
    if (filters.hideSyncMerges && e.merge_type === "SyncBackMerge") {
      return false;
    }
    return (
      visibleBranchIds.has(e.from_branch_id) &&
      visibleBranchIds.has(e.to_branch_id)
    );
  });

  return {
    branches,
    branchById,
    commits,
    commitBySha,
    edges,
    worldBounds: {
      x: 0,
      y: 0,
      width: Math.max(800, maxX),
      height: Math.max(500, maxY),
    },
    // From every commit in the window, so collapsed lanes don't leave holes in the time axis.
    columnTimes: columnTimes(graph.commits),
  };
}
