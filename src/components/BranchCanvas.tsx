import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { LANE_HEIGHT, ROW_HEIGHT, buildSceneGeometry, getLodLevel } from "../canvas/layoutGeometry";
import { getMinimapTransform, minimapToWorld } from "../canvas/layers/minimap";
import { RULER_HEIGHT } from "../canvas/layers/timeRuler";
import { useSpotlightTransition } from "../canvas/useSpotlightTransition";
import {
  hitTestBranch,
  hitTestCommit,
  renderMinimap,
  renderScene,
} from "../canvas/renderer";
import {
  centerOnWorldPoint,
  clampVertical,
  fitRectInViewport,
  getVisibleWorldRect,
  keepPointInView,
  openingView,
  rectInView,
  screenToWorld,
  type ViewportState,
  worldToScreen,
  zoomAtPoint,
  zoomY,
} from "../canvas/viewport";
import { useGitMapStore } from "../store/useGitMapStore";
import { CanvasHud } from "./CanvasHud";
import { EmptyState } from "./EmptyState";
import { formatDate } from "./LineageRail";
import { LoadingOverlay } from "./LoadingOverlay";
import { MapContextMenu, type MenuItem } from "./MapContextMenu";
import { MapHoverCard, type HoverTarget } from "./MapHoverCard";
import { branchStatusLabel } from "./ui/StatusBadge";
import { FONT_MONO, FONT_SANS } from "../theme/canvasTheme";
import { publishCanvasProbe } from "../e2e/canvasProbe";
import type { LaneLabel } from "../canvas/layers/shared";

interface BranchCanvasProps {
  onOpenRepo: () => void;
}

const MINIMAP_W = 196;
const MINIMAP_H = 112;
/**
 * Below this pane width the minimap and the bottom-right HUD would collide (e.g. a 1024px window
 * with the spotlight open), so the minimap steps aside; the HUD's Fit still recovers the view.
 */
const MINIMAP_MIN_PANE_WIDTH = 520;
const ZOOM_STEP = 1.2;
const CANVAS_FONTS = [
  `400 11px ${FONT_SANS}`,
  `600 11px ${FONT_SANS}`,
  `500 10px ${FONT_MONO}`,
];

/**
 * Fields, menus, radio groups and dialogs handle their own keys; the map's shortcuts must not
 * also fire from inside them (e.g. ←/→ in the time-window control).
 */
function isOwnKeyTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return !!target.closest(
    'input, textarea, select, [contenteditable="true"], [role="radiogroup"], [role="listbox"], [role="menu"], [role="dialog"], [role="combobox"]',
  );
}

export function BranchCanvas({ onOpenRepo }: BranchCanvasProps) {
  const graph = useGitMapStore((s) => s.graph);
  const recentRepos = useGitMapStore((s) => s.recentRepos);
  const openRepository = useGitMapStore((s) => s.openRepository);
  const removeRecentRepo = useGitMapStore((s) => s.removeRecentRepo);
  const selectedCommitSha = useGitMapStore((s) => s.selectedCommitSha);
  const lineage = useGitMapStore((s) => s.lineage);
  const filters = useGitMapStore((s) => s.filters);
  const expandedBranchIds = useGitMapStore((s) => s.expandedBranchIds);
  const zoomPercent = useGitMapStore((s) => s.zoomPercent);
  const setZoomPercent = useGitMapStore((s) => s.setZoomPercent);
  const selectCommit = useGitMapStore((s) => s.selectCommit);
  const selectBranch = useGitMapStore((s) => s.selectBranch);
  const openBranchReview = useGitMapStore((s) => s.openBranchReview);
  const selectedBranchId = useGitMapStore((s) => s.selectedBranchId);
  // A lane selected as a whole: no commit selected, the branch is.
  const wholeBranchId = selectedCommitSha ? null : selectedBranchId;
  const branchReview = useGitMapStore((s) =>
    wholeBranchId ? (s.branchReviews[wholeBranchId] ?? null) : null,
  );
  const focusBranchNonce = useGitMapStore((s) => s.focusBranchNonce);
  const toggleBranchExpanded = useGitMapStore((s) => s.toggleBranchExpanded);
  const copy = useGitMapStore((s) => s.copy);
  const consumeRestoredViewport = useGitMapStore((s) => s.consumeRestoredViewport);
  const rememberViewport = useGitMapStore((s) => s.rememberViewport);
  const focusOnCommit = useGitMapStore((s) => s.focusOnCommit);
  const focusNonce = useGitMapStore((s) => s.focusNonce);
  const focusCommitSha = useGitMapStore((s) => s.focusCommitSha);
  const focusBranchId = useGitMapStore((s) => s.focusBranchId);
  const fitRequestNonce = useGitMapStore((s) => s.fitRequestNonce);
  const theme = useGitMapStore((s) => s.theme);
  const loading = useGitMapStore((s) => s.loading);
  const loadStage = useGitMapStore((s) => s.loadStage);

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const minimapRef = useRef<HTMLCanvasElement>(null);

  const [size, setSize] = useState({ width: 800, height: 600 });
  const [vp, setVp] = useState<ViewportState>({ panX: 60, panY: 60, zoom: 1 });
  // Hit testing. In the overview commits aren't drawn (a "14px" radius there would span hundreds
  // of them), and a lane is a thin line, so its whole row band is the target.
  const overview = getLodLevel(vp.zoom) === "overview";
  const commitAt = (x: number, y: number, radius: number) =>
    overview ? null : hitTestCommit(scene, x, y, radius);
  const laneAt = (x: number, y: number) =>
    hitTestBranch(scene, x, y, overview ? (ROW_HEIGHT - LANE_HEIGHT) / 2 : 0);
  const [hoveredCommitSha, setHoveredCommitSha] = useState<string | null>(null);
  const [hoveredBranchId, setHoveredBranchId] = useState<string | null>(null);
  // Where the mouse rests on the map (canvas coordinates), for the hover card.
  const [hoverPoint, setHoverPoint] = useState<{ x: number; y: number } | null>(null);
  const [menu, setMenu] = useState<
    { x: number; y: number; sha: string | null; branchId: string } | null
  >(null);
  const [isDragging, setIsDragging] = useState(false);
  const [minimapDrag, setMinimapDrag] = useState(false);
  // The spotlight follows the selection: a commit's lineage, or a whole branch's relatives.
  const spotlight = useSpotlightTransition(selectedCommitSha ? lineage : branchReview);
  // Bumped once the bundled faces are ready: canvas text never re-renders on its own when a
  // webfont arrives, so the first frames would otherwise keep the fallback face.
  const [fontEpoch, setFontEpoch] = useState(0);

  useEffect(() => {
    if (!document.fonts) return;
    let cancelled = false;
    void Promise.all(
      CANVAS_FONTS.map((f) => document.fonts.load(f).catch(() => [])),
    ).then(() => {
      if (!cancelled) setFontEpoch((n) => n + 1);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    startPanX: number;
    startPanY: number;
  }>({ active: false, moved: false, startX: 0, startY: 0, startPanX: 0, startPanY: 0 });

  const scene = useMemo(
    () => buildSceneGeometry(graph, filters, selectedCommitSha, expandedBranchIds),
    [graph, filters, selectedCommitSha, expandedBranchIds],
  );

  // Resize observer
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      setSize({ width: Math.max(100, rect.width), height: Math.max(100, rect.height) });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [graph]);

  // The branch index and the lineage spotlight slide in from either side and narrow the map.
  // Keep the selected commit on screen while they do, provided it was on screen before.
  const selectedPointRef = useRef<{ x: number; y: number } | null>(null);
  const worldBoundsRef = useRef<typeof scene.worldBounds | null>(null);
  // The lane of a branch selected as a whole, kept on screen like a selected commit.
  const selectedLaneRef = useRef<typeof scene.worldBounds | null>(null);
  // True from a repository opening until the user moves the map: panels that slide in or out
  // meanwhile (the branch index appears with the first repository) re-run the opening view.
  const autoViewRef = useRef(false);
  worldBoundsRef.current = scene.branches.length > 0 ? scene.worldBounds : null;
  selectedPointRef.current = selectedCommitSha
    ? (scene.commitBySha.get(selectedCommitSha) ?? null)
    : null;
  selectedLaneRef.current = wholeBranchId ? (scene.branchById.get(wholeBranchId)?.rect ?? null) : null;
  const prevSizeRef = useRef(size);
  useEffect(() => {
    const prev = prevSizeRef.current;
    prevSizeRef.current = size;
    if (prev.width === size.width && prev.height === size.height) return;
    const p = selectedPointRef.current;
    const world = worldBoundsRef.current;
    const lane = selectedLaneRef.current;
    if (p || lane) autoViewRef.current = false;
    if (!p && lane) {
      // A selected lane that was on screen stays on screen: re-centred, or fitted when it no
      // longer fits at the current zoom.
      setVp((cur) => {
        if (!rectInView(cur, lane, prev.width, prev.height)) return cur;
        if (rectInView(cur, lane, size.width, size.height)) return cur;
        const fit = fitRectInViewport(lane, size.width, size.height, 72);
        const zoom = Math.min(cur.zoom, fit.zoom);
        if (zoom !== cur.zoom) setZoomPercent(zoom * 100);
        return centerOnWorldPoint({ ...cur, zoom }, lane.x + lane.width / 2, lane.y + lane.height / 2, size.width, size.height);
      });
      return;
    }
    if (autoViewRef.current && world) {
      const next = openingView(world, size.width, size.height, 48);
      setVp(next);
      setZoomPercent(next.zoom * 100);
      return;
    }
    if (!p) {
      // Nothing selected: if the whole map was on screen (e.g. a panel slides in or out), keep
      // it all on screen and centred, zooming out only as far as the new size needs.
      setVp((cur) => {
        if (!world || !rectInView(cur, world, prev.width, prev.height)) return cur;
        const fit = fitRectInViewport(world, size.width, size.height, 48).zoom;
        const zoom = Math.min(cur.zoom, fit);
        const next = centerOnWorldPoint(
          { ...cur, zoom },
          world.x + world.width / 2,
          world.y + world.height / 2,
          size.width,
          size.height,
        );
        if (zoom !== cur.zoom) setZoomPercent(zoom * 100);
        return next;
      });
      return;
    }
    setVp((cur) => {
      const s = worldToScreen(cur, p.x, p.y);
      const wasVisible = s.x >= 0 && s.x <= prev.width && s.y >= 0 && s.y <= prev.height;
      return wasVisible ? keepPointInView(cur, p.x, p.y, size.width, size.height, 56) : cur;
    });
  }, [size]);

  // Sync toolbar zoomPercent changes into viewport
  useEffect(() => {
    const targetZoom = zoomPercent / 100;
    setVp((prev) => {
      // Relative: zoomed far out, a whole step is far less than 0.005 in absolute terms.
      if (Math.abs(Math.log(prev.zoom / targetZoom)) < 0.005) return prev;
      autoViewRef.current = false;
      return zoomAtPoint(prev, size.width / 2, size.height / 2, targetZoom);
    });
  }, [zoomPercent, size.width, size.height]);

  // The canvas container only mounts once a graph is loaded, so on the render that opens a
  // repo `size` still holds its 800x600 default. Fits measure the container directly.
  const measureView = () => {
    const rect = containerRef.current?.getBoundingClientRect();
    return rect && rect.width > 0 && rect.height > 0
      ? { width: rect.width, height: rect.height }
      : size;
  };

  // A repository opened, or the window or trunk changed: start from a readable overview.
  useEffect(() => {
    if (!graph || scene.branches.length === 0) return;
    const restored = useGitMapStore.getState().restoredViewport;
    if (restored) {
      // Reopening a repository: back where the user left it.
      consumeRestoredViewport();
      setVp(restored);
      setZoomPercent(restored.zoom * 100);
      autoViewRef.current = false;
      return;
    }
    const view = measureView();
    const next = openingView(scene.worldBounds, view.width, view.height, 48);
    setVp(next);
    setZoomPercent(next.zoom * 100);
    autoViewRef.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitRequestNonce]);

  // Center on focused commit
  useEffect(() => {
    if (!focusCommitSha) return;
    const pc = scene.commitBySha.get(focusCommitSha);
    if (!pc) return;
    autoViewRef.current = false;
    setVp((prev) =>
      clampVertical(centerOnWorldPoint(prev, pc.x, pc.y, size.width, size.height), scene.worldBounds, size.height),
    );
    // Only when asked (focusNonce), not when the scene or size changes later.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusCommitSha, focusNonce]);

  // Fit focused branch
  useEffect(() => {
    if (!focusBranchId) return;
    const pb = scene.branchById.get(focusBranchId);
    if (!pb) return;
    autoViewRef.current = false;
    const view = measureView();
    const fitted = fitRectInViewport(pb.rect, view.width, view.height, 96);
    setVp(fitted);
    setZoomPercent(fitted.zoom * 100);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusBranchId, focusBranchNonce]);

  // Remember where the user left the map, once it has settled after they moved it.
  useEffect(() => {
    if (!graph || autoViewRef.current) return;
    const t = setTimeout(() => rememberViewport(vp), 600);
    return () => clearTimeout(t);
  }, [vp, graph, rememberViewport]);

  // Render main canvas + minimap on dirty state
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(size.width * dpr);
    canvas.height = Math.floor(size.height * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const raf = requestAnimationFrame(() => {
      const labelSink: LaneLabel[] | undefined = import.meta.env.MODE === "e2e" ? [] : undefined;
      renderScene(ctx, size.width, size.height, dpr, vp, scene, {
        labelSink,
        theme,
        selectedCommitSha,
        selectedBranchId: wholeBranchId,
        hoveredCommitSha,
        hoveredBranchId,
        lineage: spotlight.lineage,
        spotlightProgress: spotlight.progress,
      });
      if (import.meta.env.MODE === "e2e") {
        const toPage = (wx: number, wy: number) => {
          const rect = canvas.getBoundingClientRect();
          const s = worldToScreen(vp, wx, wy);
          return { x: rect.left + s.x, y: rect.top + s.y };
        };
        publishCanvasProbe({
          viewport: vp,
          size,
          commitPoint: (sha) => {
            const pc = scene.commitBySha.get(sha);
            return pc ? toPage(pc.x, pc.y) : null;
          },
          commitShas: () => scene.commits.map((c) => c.commit.sha),
          commits: () =>
            scene.commits.map((c) => ({
              sha: c.commit.sha,
              summary: c.commit.summary,
              branchId: c.commit.owning_branch_id,
            })),
          laneIds: () => scene.branches.map((b) => b.branch.id),
          lanePoint: (id) => {
            const pb = scene.branchById.get(id);
            if (!pb) return null;
            const own = scene.commits.filter((c) => c.commit.owning_branch_id === id);
            // Midway between the lane's first two commits, clear of both; else its start.
            const y = pb.rect.y + pb.rect.height / 2;
            const x = own.length >= 2 ? (own[0].x + own[1].x) / 2 : pb.rect.x + 4;
            return toPage(x, y);
          },
          emptyPoint: () => {
            const rect = canvas.getBoundingClientRect();
            for (let sy = RULER_HEIGHT + 30; sy < size.height * 0.6; sy += 23) {
              for (let sx = 40; sx < size.width - 40; sx += 37) {
                const w = screenToWorld(vp, sx, sy);
                const near = commitAt(w.x, w.y, 40 / vp.zoom);
                if (near || laneAt(w.x, w.y)) continue;
                const hit = document.elementFromPoint(rect.left + sx, rect.top + sy);
                if (hit === canvas) return { x: rect.left + sx, y: rect.top + sy };
              }
            }
            return null;
          },
          pillPoint: (id) => {
            const pos = scene.branchById.get(id)?.collapsedPillPos;
            return pos ? toPage(pos.x, pos.y) : null;
          },
          laneLabels: () =>
            (labelSink ?? []).map((l) => {
              const a = toPage(l.x, l.y);
              return { branchId: l.branchId, text: l.text, x: a.x, y: a.y, width: l.width * vp.zoom, height: l.height * zoomY(vp.zoom) };
            }),
          hovered: { commitSha: hoveredCommitSha, branchId: hoveredBranchId },
          frames: (window.__gitmapCanvas?.frames ?? 0) + 1,
        });
      }

      const mini = minimapRef.current;
      if (mini) {
        mini.width = Math.floor(MINIMAP_W * dpr);
        mini.height = Math.floor(MINIMAP_H * dpr);
        const mctx = mini.getContext("2d");
        if (mctx) {
          renderMinimap(
            mctx,
            MINIMAP_W,
            MINIMAP_H,
            dpr,
            vp,
            size.width,
            size.height,
            scene,
            theme,
          );
        }
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [
    size,
    vp,
    scene,
    theme,
    selectedCommitSha,
    wholeBranchId,
    hoveredCommitSha,
    hoveredBranchId,
    spotlight.lineage,
    spotlight.progress,
    fontEpoch,
  ]);

  // Wheel pan + pinch zoom
  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLCanvasElement>) => {
      e.preventDefault();
      autoViewRef.current = false;
      const rect = e.currentTarget.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      if (e.ctrlKey || e.metaKey) {
        const factor = Math.exp(-e.deltaY * 0.008);
        setVp((prev) => {
          const next = zoomAtPoint(prev, sx, sy, prev.zoom * factor);
          setZoomPercent(next.zoom * 100);
          return next;
        });
      } else {
        setVp((prev) => ({
          ...prev,
          panX: prev.panX - e.deltaX,
          panY: prev.panY - e.deltaY,
        }));
      }
    },
    [setZoomPercent],
  );

  // Pointers currently down on the map (mouse, pen or fingers), for drag-to-pan and pinch.
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ dist: number; zoom: number; midX: number; midY: number } | null>(null);

  const localPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const pinchState = () => {
    const [a, b] = [...pointersRef.current.values()];
    return {
      dist: Math.hypot(a.x - b.x, a.y - b.y),
      midX: (a.x + b.x) / 2,
      midY: (a.y + b.y) / 2,
    };
  };

  const updateHover = (sx: number, sy: number) => {
    if (sy < RULER_HEIGHT) {
      // The pinned time ruler covers whatever is beneath it.
      setHoveredCommitSha(null);
      setHoveredBranchId(null);
      return;
    }
    const world = screenToWorld(vp, sx, sy);
    const hitC = commitAt(world.x, world.y, 14 / vp.zoom);
    setHoveredCommitSha(hitC?.commit.sha ?? null);
    if (!hitC) {
      const hitB = laneAt(world.x, world.y);
      setHoveredBranchId(hitB?.branch.id ?? null);
    } else {
      setHoveredBranchId(hitC.commit.owning_branch_id);
    }
    setHoverPoint({ x: sx, y: sy });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    // Keep receiving moves past the map's edge until the pointer is released.
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Not an active pointer (e.g. a synthetic event); panning still works inside the map.
    }
    const p = localPoint(e);
    pointersRef.current.set(e.pointerId, p);
    if (pointersRef.current.size === 2) {
      // Second finger: pinch-zoom (and pan with the midpoint) instead of dragging.
      const s = pinchState();
      pinchRef.current = { dist: s.dist, zoom: vp.zoom, midX: s.midX, midY: s.midY };
      dragRef.current.active = false;
      dragRef.current.moved = true;
      autoViewRef.current = false;
      return;
    }
    dragRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      startPanX: vp.panX,
      startPanY: vp.panY,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = localPoint(e);
    if (pointersRef.current.has(e.pointerId)) pointersRef.current.set(e.pointerId, p);

    const pinch = pinchRef.current;
    if (pinch && pointersRef.current.size >= 2) {
      const s = pinchState();
      setVp((prev) => {
        const zoomed = zoomAtPoint(prev, pinch.midX, pinch.midY, (pinch.zoom * s.dist) / Math.max(1, pinch.dist));
        const next = { ...zoomed, panX: zoomed.panX + s.midX - pinch.midX, panY: zoomed.panY + s.midY - pinch.midY };
        setZoomPercent(next.zoom * 100);
        return next;
      });
      pinchRef.current = { ...pinch, midX: s.midX, midY: s.midY, zoom: pinch.zoom, dist: pinch.dist };
      return;
    }

    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (Math.hypot(dx, dy) > 3) {
        dragRef.current.moved = true;
        autoViewRef.current = false;
        setHoverPoint(null);
      }
      setVp((prev) => ({
        ...prev,
        panX: dragRef.current.startPanX + dx,
        panY: dragRef.current.startPanY + dy,
      }));
      return;
    }

    if (e.pointerType === "mouse") updateHover(p.x, p.y);
  };

  const endPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (pointersRef.current.size < 2) pinchRef.current = null;
    if (pointersRef.current.size === 0) {
      dragRef.current.active = false;
      setIsDragging(false);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const wasPinching = pinchRef.current !== null || pointersRef.current.size > 1;
    const wasMoved = dragRef.current.moved;
    const tracked = pointersRef.current.has(e.pointerId);
    endPointer(e);
    if (!tracked || wasMoved || wasPinching) return;

    const { x: sx, y: sy } = localPoint(e);
    if (sy < RULER_HEIGHT) return;
    const world = screenToWorld(vp, sx, sy);

    // Fingers are less precise than a mouse: a larger target for touch.
    const radius = (e.pointerType === "touch" ? 24 : 16) / vp.zoom;
    const hitC = commitAt(world.x, world.y, radius);
    if (hitC) {
      void selectCommit(hitC.commit.sha);
      return;
    }

    // Check collapsed +N pill click
    for (const pb of scene.branches) {
      if (pb.collapsedPillPos && pb.collapsedCount > 0) {
        const dx = world.x - pb.collapsedPillPos.x;
        const dy = world.y - pb.collapsedPillPos.y;
        if (Math.abs(dx) <= 28 && Math.abs(dy) <= 14) {
          toggleBranchExpanded(pb.branch.id);
          return;
        }
      }
    }

    // Clicking a lane (its body or its name) selects the branch as a whole.
    const hitB = laneAt(world.x, world.y);
    if (hitB) {
      void selectBranch(hitB.branch.id);
      return;
    }

    // Clicking empty space clears the selection.
    void selectCommit(null);
  };

  const fitLane = (branchId: string) => {
    const pb = scene.branchById.get(branchId);
    if (!pb) return;
    autoViewRef.current = false;
    const fitted = fitRectInViewport(pb.rect, size.width, size.height, 84);
    setVp(fitted);
    setZoomPercent(fitted.zoom * 100);
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const world = screenToWorld(vp, sx, sy);
    const hitC = commitAt(world.x, world.y, 16 / vp.zoom);
    const branchId = hitC?.commit.owning_branch_id ?? laneAt(world.x, world.y)?.branch.id;
    if (!branchId) {
      setMenu(null);
      return;
    }
    setHoverPoint(null);
    setMenu({ x: sx, y: sy, sha: hitC?.commit.sha ?? null, branchId });
  };

  const closeMenu = useCallback(() => {
    setMenu(null);
    canvasRef.current?.focus({ preventScroll: true });
  }, []);

  const menuItems = (() => {
    if (!menu) return [];
    const branch = scene.branchById.get(menu.branchId)?.branch;
    const commit = menu.sha ? scene.commitBySha.get(menu.sha)?.commit : undefined;
    const items: MenuItem[] = [];
    if (commit) {
      items.push(
        { label: "Show lineage", onSelect: () => void selectCommit(commit.sha) },
        { label: "Copy SHA", onSelect: () => void copy(commit.sha, "SHA") },
        { label: "Copy summary", onSelect: () => void copy(commit.summary, "commit summary") },
      );
    }
    if (branch) {
      if (commit || wholeBranchId !== branch.id) {
        items.push({ label: "Select branch", onSelect: () => void selectBranch(branch.id) });
      }
      items.push({ label: "Review branch", hint: "R", onSelect: () => openBranchReview(branch.id) });
      items.push({ label: "Copy branch name", onSelect: () => void copy(branch.display_name, "branch name") });
      items.push({ label: "Fit this lane", hint: "double-click", onSelect: () => fitLane(branch.id) });
      if (branch.fork_commit_sha) {
        const fork = branch.fork_commit_sha;
        items.push({ label: "Go to fork point", hint: "↑", onSelect: () => void focusOnCommit(fork) });
      }
      if (branch.direct_merge_commit_sha) {
        const merge = branch.direct_merge_commit_sha;
        items.push({ label: "Go to merge", hint: "↓", onSelect: () => void focusOnCommit(merge) });
      }
    }
    return items;
  })();

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const world = screenToWorld(vp, e.clientX - rect.left, e.clientY - rect.top);
    const hitB = laneAt(world.x, world.y);
    if (hitB) fitLane(hitB.branch.id);
  };

  // Minimap: press to jump, drag to pan. Grabbing inside the reticle keeps the grab offset so
  // the view doesn't snap its centre to the pointer.
  const minimapGrabRef = useRef<{ dx: number; dy: number } | null>(null);

  const minimapWorldPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const t = getMinimapTransform(scene.worldBounds, MINIMAP_W, MINIMAP_H);
    return minimapToWorld(t, e.clientX - rect.left, e.clientY - rect.top);
  };

  const centerViewOn = (wx: number, wy: number) => {
    setVp((prev) =>
      clampVertical(centerOnWorldPoint(prev, wx, wy, size.width, size.height), scene.worldBounds, size.height),
    );
  };

  const handleMinimapPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    autoViewRef.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
    const w = minimapWorldPoint(e);
    const vis = getVisibleWorldRect(vp, size.width, size.height);
    const inside =
      w.x >= vis.x && w.x <= vis.x + vis.width && w.y >= vis.y && w.y <= vis.y + vis.height;
    const grab = inside
      ? { dx: w.x - (vis.x + vis.width / 2), dy: w.y - (vis.y + vis.height / 2) }
      : { dx: 0, dy: 0 };
    minimapGrabRef.current = grab;
    setMinimapDrag(true);
    centerViewOn(w.x - grab.dx, w.y - grab.dy);
  };

  const handleMinimapPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const grab = minimapGrabRef.current;
    if (!grab) return;
    const w = minimapWorldPoint(e);
    centerViewOn(w.x - grab.dx, w.y - grab.dy);
  };

  const endMinimapDrag = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    minimapGrabRef.current = null;
    setMinimapDrag(false);
  };

  const fitAll = useCallback(() => {
    if (scene.branches.length === 0) return;
    autoViewRef.current = false;
    const fitted = fitRectInViewport(scene.worldBounds, size.width, size.height, 48);
    // A whole long history is an overview: its first row goes at the top, under the time ruler,
    // not in the middle of the screen.
    const next = getLodLevel(fitted.zoom) === "overview" ? clampVertical(fitted, scene.worldBounds, size.height, 48) : fitted;
    setVp(next);
    setZoomPercent(next.zoom * 100);
  }, [scene, size.width, size.height, setZoomPercent]);

  // Keyboard navigation along branch commits, fork parent, merge target
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isOwnKeyTarget(e.target)) return;
      if (e.key === "Escape") {
        void selectCommit(null);
        return;
      }
      if ((e.key === "f" || e.key === "F") && !e.metaKey && !e.ctrlKey && !e.altKey) {
        fitAll();
        return;
      }
      if (!graph) return;
      // R: review the selected branch, or the lane of the selected commit.
      if ((e.key === "r" || e.key === "R") && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (selectedBranchId) {
          e.preventDefault();
          openBranchReview(selectedBranchId);
        }
        return;
      }
      const NAV = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "Enter"];
      if (!NAV.includes(e.key) || e.metaKey || e.ctrlKey || e.altKey) return;

      // Pans just enough to keep a keyboard-selected commit on screen.
      const go = (sha: string) => {
        e.preventDefault();
        autoViewRef.current = false;
        void selectCommit(sha);
        const pc = scene.commitBySha.get(sha);
        if (pc) setVp((prev) => keepPointInView(prev, pc.x, pc.y, size.width, size.height, 72));
      };

      if (!selectedCommitSha && selectedBranchId) {
        // A whole branch is selected: step into it, at its newest commit (Home: its oldest).
        const lane = graph.branches.find((b) => b.id === selectedBranchId);
        const shas = lane?.commit_shas ?? [];
        if (shas.length === 0) return;
        if (e.key === "Home" || e.key === "ArrowLeft") go(shas[0]);
        else if (e.key === "End" || e.key === "ArrowRight" || e.key === "Enter") go(shas[shas.length - 1]);
        else if (e.key === "ArrowUp" && lane?.fork_commit_sha) go(lane.fork_commit_sha);
        else if (e.key === "ArrowDown" && lane?.direct_merge_commit_sha) go(lane.direct_merge_commit_sha);
        return;
      }
      if (!selectedCommitSha) {
        // Nothing selected yet: start from the commit nearest the middle of the view.
        if (e.key === "Enter" || e.key.startsWith("Arrow")) {
          const mid = screenToWorld(vp, size.width / 2, size.height / 2);
          let best: (typeof scene.commits)[number] | null = null;
          let bestD = Infinity;
          for (const pc of scene.commits) {
            const d = (pc.x - mid.x) ** 2 + (pc.y - mid.y) ** 2;
            if (d < bestD) {
              bestD = d;
              best = pc;
            }
          }
          if (best) go(best.commit.sha);
        }
        return;
      }
      const current = graph.commits.find((c) => c.sha === selectedCommitSha);
      if (!current) return;
      const branch = graph.branches.find((b) => b.id === current.owning_branch_id);
      if (!branch) return;
      const shas = branch.commit_shas;
      const idx = shas.indexOf(selectedCommitSha);

      if (e.key === "ArrowLeft" && idx > 0) go(shas[idx - 1]);
      else if (e.key === "ArrowRight" && idx >= 0 && idx < shas.length - 1) go(shas[idx + 1]);
      else if (e.key === "Home" && shas.length > 0) go(shas[0]);
      else if (e.key === "End" && shas.length > 0) go(shas[shas.length - 1]);
      else if (e.key === "ArrowUp" && branch.fork_commit_sha) go(branch.fork_commit_sha);
      else if (e.key === "ArrowDown" && branch.direct_merge_commit_sha) go(branch.direct_merge_commit_sha);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    selectedCommitSha,
    selectedBranchId,
    graph,
    scene,
    vp,
    size.width,
    size.height,
    selectCommit,
    openBranchReview,
    fitAll,
  ]);

  const hintId = useId();
  // Read out the selection for screen readers: the map itself is pixels.
  const announcement = useMemo(() => {
    if (!graph) return "";
    if (!selectedCommitSha && selectedBranchId) {
      const b = graph.branches.find((x) => x.id === selectedBranchId);
      if (!b) return "";
      const total = branchReview?.total_commits ?? b.commit_shas.length;
      return `Selected branch ${b.display_name} (${branchStatusLabel(b.status)}), ${total} commit${total === 1 ? "" : "s"}. Press R to review it.`;
    }
    if (!selectedCommitSha) return "";
    const c = graph.commits.find((x) => x.sha === selectedCommitSha);
    if (!c) return "";
    const b = graph.branches.find((x) => x.id === c.owning_branch_id);
    const pos = b ? `, commit ${b.commit_shas.indexOf(c.sha) + 1} of ${b.commit_shas.length}` : "";
    const lane = b ? ` On ${b.display_name} (${branchStatusLabel(b.status)})${pos}.` : "";
    return `Selected ${c.summary}, ${c.short_sha} by ${c.author}, ${formatDate(c.timestamp)}.${lane}`;
  }, [selectedCommitSha, selectedBranchId, branchReview, graph]);

  // The hover card shows at once for a commit; for a lane body only after the pointer rests,
  // so sweeping across the map doesn't flash cards.
  const hoverKey = hoveredCommitSha ?? (hoveredBranchId ? `lane:${hoveredBranchId}` : null);
  const [shownHoverKey, setShownHoverKey] = useState<string | null>(null);
  useEffect(() => {
    if (!hoverKey) {
      setShownHoverKey(null);
      return;
    }
    const t = setTimeout(() => setShownHoverKey(hoverKey), hoveredCommitSha ? 80 : 450);
    return () => clearTimeout(t);
  }, [hoverKey, hoveredCommitSha]);

  const hoverTarget: HoverTarget | null = useMemo(() => {
    if (!hoverKey || shownHoverKey !== hoverKey || isDragging || !hoverPoint) return null;
    if (hoveredCommitSha) {
      // The spotlight already shows the selected commit.
      if (hoveredCommitSha === selectedCommitSha) return null;
      const pc = scene.commitBySha.get(hoveredCommitSha);
      if (!pc) return null;
      return {
        kind: "commit",
        commit: pc.commit,
        branch: scene.branchById.get(pc.commit.owning_branch_id)?.branch,
      };
    }
    const pb = hoveredBranchId ? scene.branchById.get(hoveredBranchId) : undefined;
    return pb ? { kind: "lane", branch: pb.branch } : null;
  }, [
    hoverKey,
    shownHoverKey,
    isDragging,
    hoverPoint,
    hoveredCommitSha,
    hoveredBranchId,
    selectedCommitSha,
    scene,
  ]);

  // A commit's card hangs off the commit itself; a lane's follows the pointer.
  const hoverAnchor =
    hoverTarget?.kind === "commit"
      ? (() => {
          const pc = scene.commitBySha.get(hoverTarget.commit.sha)!;
          return worldToScreen(vp, pc.x, pc.y);
        })()
      : hoverPoint;

  if (!graph) {
    return (
      <EmptyState
        loading={loading}
        loadStage={loadStage}
        recentRepos={recentRepos}
        onOpenRepo={onOpenRepo}
        onOpenRecent={(path) => void openRepository(path)}
        onRemoveRecent={(path) => void removeRecentRepo(path)}
      />
    );
  }

  return (
    <main
      ref={containerRef}
      className="relative flex-1 overflow-hidden select-none"
    >
      <canvas
        ref={canvasRef}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={endPointer}
        onPointerLeave={(e) => {
          if (e.pointerType !== "mouse" || dragRef.current.active) return;
          setHoveredCommitSha(null);
          setHoveredBranchId(null);
          setHoverPoint(null);
        }}
        onDoubleClick={handleDoubleClick}
        onContextMenu={handleContextMenu}
        onKeyDown={(e) => {
          // Shift+F10 or the context-menu key: the menu for the selected commit or lane.
          if (!(e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey))) return;
          if (selectedCommitSha) {
            const pc = scene.commitBySha.get(selectedCommitSha);
            if (!pc) return;
            e.preventDefault();
            const p = worldToScreen(vp, pc.x, pc.y);
            setMenu({ x: p.x, y: p.y, sha: pc.commit.sha, branchId: pc.commit.owning_branch_id });
          } else if (wholeBranchId) {
            const pb = scene.branchById.get(wholeBranchId);
            if (!pb) return;
            e.preventDefault();
            const p = worldToScreen(vp, pb.rect.x + 24, pb.rect.y + pb.rect.height / 2);
            setMenu({
              x: Math.max(8, Math.min(size.width - 8, p.x)),
              y: Math.max(RULER_HEIGHT, Math.min(size.height - 8, p.y)),
              sha: null,
              branchId: wholeBranchId,
            });
          }
        }}
        tabIndex={0}
        role="application"
        aria-roledescription="branch map"
        aria-label={`Branch map of ${graph.repo_name}`}
        aria-describedby={hintId}
        className={`h-full w-full touch-none outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
          isDragging
            ? "cursor-grabbing"
            : hoveredCommitSha
              ? "cursor-pointer"
              : "cursor-grab"
        }`}
      />

      <p id={hintId} className="sr-only">
        Click a lane to select the branch, or a commit to select it. Arrow keys move between
        commits: left and right along a lane, up to where the lane was forked, down to where it
        was merged. Home and End jump to the lane's first and last commit. R reviews the selected
        branch. F fits the map, Escape clears the selection.
      </p>
      <div aria-live="polite" aria-atomic="true" className="sr-only" data-testid="map-announcer">
        {announcement}
      </div>

      {loadStage && <LoadingOverlay stage={loadStage} />}

      {menu && menuItems.length > 0 && (
        <MapContextMenu
          label={menu.sha ? "Commit actions" : "Lane actions"}
          items={menuItems}
          x={menu.x}
          y={menu.y}
          boundsWidth={size.width}
          boundsHeight={size.height}
          onClose={closeMenu}
        />
      )}

      {hoverTarget && hoverAnchor && !menu && (
        <MapHoverCard
          target={hoverTarget}
          x={hoverAnchor.x}
          y={hoverAnchor.y}
          boundsWidth={size.width}
          boundsHeight={size.height}
        />
      )}

      {/* Minimap */}
      {size.width >= MINIMAP_MIN_PANE_WIDTH &&
        !rectInView(vp, scene.worldBounds, size.width, size.height) && (
        <div className="pointer-events-auto absolute bottom-3 left-3 overflow-hidden rounded-[6px] border border-hairline-strong bg-surface shadow-[0_8px_24px_-12px_rgb(0_0_0/0.4)]">
          <canvas
            ref={minimapRef}
            width={MINIMAP_W}
            height={MINIMAP_H}
            aria-label="Overview map: press or drag to move the view"
            onPointerDown={handleMinimapPointerDown}
            onPointerMove={handleMinimapPointerMove}
            onPointerUp={endMinimapDrag}
            onPointerCancel={endMinimapDrag}
            style={{ width: MINIMAP_W, height: MINIMAP_H, touchAction: "none" }}
            className={`block ${minimapDrag ? "cursor-grabbing" : "cursor-grab"}`}
          />
        </div>
      )}

      <CanvasHud
        className="absolute right-3 bottom-3"
        zoomPercent={zoomPercent}
        onZoomIn={() => setZoomPercent(zoomPercent * ZOOM_STEP)}
        onZoomOut={() => setZoomPercent(zoomPercent / ZOOM_STEP)}
        onResetZoom={() => setZoomPercent(100)}
        onFit={fitAll}
      />
    </main>
  );
}
