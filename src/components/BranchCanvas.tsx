import { Clock, FolderGit2, Maximize2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildSceneGeometry } from "../canvas/layoutGeometry";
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
  fitRectInViewport,
  getVisibleWorldRect,
  screenToWorld,
  type ViewportState,
  zoomAtPoint,
} from "../canvas/viewport";
import { useGitMapStore } from "../store/useGitMapStore";
import { FONT_MONO, FONT_SANS } from "../theme/canvasTheme";

interface BranchCanvasProps {
  onOpenRepo: () => void;
}

const MINIMAP_W = 196;
const MINIMAP_H = 112;
const CANVAS_FONTS = [
  `400 11px ${FONT_SANS}`,
  `600 11px ${FONT_SANS}`,
  `500 10px ${FONT_MONO}`,
];

export function BranchCanvas({ onOpenRepo }: BranchCanvasProps) {
  const graph = useGitMapStore((s) => s.graph);
  const recentRepos = useGitMapStore((s) => s.recentRepos);
  const openRepository = useGitMapStore((s) => s.openRepository);
  const selectedCommitSha = useGitMapStore((s) => s.selectedCommitSha);
  const lineage = useGitMapStore((s) => s.lineage);
  const filters = useGitMapStore((s) => s.filters);
  const expandedBranchIds = useGitMapStore((s) => s.expandedBranchIds);
  const zoomPercent = useGitMapStore((s) => s.zoomPercent);
  const setZoomPercent = useGitMapStore((s) => s.setZoomPercent);
  const selectCommit = useGitMapStore((s) => s.selectCommit);
  const toggleBranchExpanded = useGitMapStore((s) => s.toggleBranchExpanded);
  const focusCommitSha = useGitMapStore((s) => s.focusCommitSha);
  const focusBranchId = useGitMapStore((s) => s.focusBranchId);
  const fitRequestNonce = useGitMapStore((s) => s.fitRequestNonce);
  const theme = useGitMapStore((s) => s.theme);
  const loading = useGitMapStore((s) => s.loading);

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const minimapRef = useRef<HTMLCanvasElement>(null);

  const [size, setSize] = useState({ width: 800, height: 600 });
  const [vp, setVp] = useState<ViewportState>({ panX: 60, panY: 60, zoom: 1 });
  const [hoveredCommitSha, setHoveredCommitSha] = useState<string | null>(null);
  const [hoveredBranchId, setHoveredBranchId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [minimapDrag, setMinimapDrag] = useState(false);
  const spotlight = useSpotlightTransition(lineage);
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

  // Sync toolbar zoomPercent changes into viewport
  useEffect(() => {
    const targetZoom = zoomPercent / 100;
    setVp((prev) => {
      if (Math.abs(prev.zoom - targetZoom) < 0.005) return prev;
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

  // Fit graph when requested
  useEffect(() => {
    if (!graph || scene.branches.length === 0) return;
    const view = measureView();
    const fitted = fitRectInViewport(scene.worldBounds, view.width, view.height, 48);
    setVp(fitted);
    setZoomPercent(fitted.zoom * 100);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitRequestNonce]);

  // Center on focused commit
  useEffect(() => {
    if (!focusCommitSha) return;
    const pc = scene.commitBySha.get(focusCommitSha);
    if (!pc) return;
    setVp((prev) => centerOnWorldPoint(prev, pc.x, pc.y, size.width, size.height));
  }, [focusCommitSha, scene.commitBySha, size.width, size.height]);

  // Fit focused branch
  useEffect(() => {
    if (!focusBranchId) return;
    const pb = scene.branchById.get(focusBranchId);
    if (!pb) return;
    const view = measureView();
    const fitted = fitRectInViewport(pb.rect, view.width, view.height, 96);
    setVp(fitted);
    setZoomPercent(fitted.zoom * 100);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusBranchId]);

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
      renderScene(ctx, size.width, size.height, dpr, vp, scene, {
        theme,
        selectedCommitSha,
        hoveredCommitSha,
        hoveredBranchId,
        lineage: spotlight.lineage,
        spotlightProgress: spotlight.progress,
      });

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

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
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

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (Math.hypot(dx, dy) > 3) {
        dragRef.current.moved = true;
      }
      setVp((prev) => ({
        ...prev,
        panX: dragRef.current.startPanX + dx,
        panY: dragRef.current.startPanY + dy,
      }));
      return;
    }

    if (sy < RULER_HEIGHT) {
      // The pinned time ruler covers whatever is beneath it.
      setHoveredCommitSha(null);
      setHoveredBranchId(null);
      return;
    }
    const world = screenToWorld(vp, sx, sy);
    const hitC = hitTestCommit(scene, world.x, world.y, 14 / vp.zoom);
    setHoveredCommitSha(hitC?.commit.sha ?? null);
    if (!hitC) {
      const hitB = hitTestBranch(scene, world.x, world.y);
      setHoveredBranchId(hitB?.branch.id ?? null);
    } else {
      setHoveredBranchId(hitC.commit.owning_branch_id);
    }
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const wasMoved = dragRef.current.moved;
    dragRef.current.active = false;
    setIsDragging(false);
    if (wasMoved) return;

    const rect = e.currentTarget.getBoundingClientRect();
    if (e.clientY - rect.top < RULER_HEIGHT) return;
    const world = screenToWorld(vp, e.clientX - rect.left, e.clientY - rect.top);

    const hitC = hitTestCommit(scene, world.x, world.y, 16 / vp.zoom);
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

    // Clicking empty space clears spotlight
    void selectCommit(null);
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const world = screenToWorld(vp, e.clientX - rect.left, e.clientY - rect.top);
    const hitB = hitTestBranch(scene, world.x, world.y);
    if (hitB) {
      const fitted = fitRectInViewport(hitB.rect, size.width, size.height, 84);
      setVp(fitted);
      setZoomPercent(fitted.zoom * 100);
    }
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
    setVp((prev) => centerOnWorldPoint(prev, wx, wy, size.width, size.height));
  };

  const handleMinimapPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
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

  // Keyboard navigation along branch commits, fork parent, merge target
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.key === "Escape") {
        void selectCommit(null);
        return;
      }
      if (e.key === "f" || e.key === "F") {
        if (scene.branches.length > 0) {
          const fitted = fitRectInViewport(scene.worldBounds, size.width, size.height, 48);
          setVp(fitted);
          setZoomPercent(fitted.zoom * 100);
        }
        return;
      }
      if (!selectedCommitSha || !graph) return;
      const current = graph.commits.find((c) => c.sha === selectedCommitSha);
      if (!current) return;
      const branch = graph.branches.find((b) => b.id === current.owning_branch_id);
      if (!branch) return;

      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        const idx = branch.commit_shas.indexOf(selectedCommitSha);
        const nextIdx = e.key === "ArrowLeft" ? idx - 1 : idx + 1;
        if (nextIdx >= 0 && nextIdx < branch.commit_shas.length) {
          const targetSha = branch.commit_shas[nextIdx];
          void selectCommit(targetSha);
          const pc = scene.commitBySha.get(targetSha);
          if (pc) {
            setVp((prev) => centerOnWorldPoint(prev, pc.x, pc.y, size.width, size.height));
          }
        }
      } else if (e.key === "ArrowUp" && branch.fork_commit_sha) {
        e.preventDefault();
        void selectCommit(branch.fork_commit_sha);
      } else if (e.key === "ArrowDown" && branch.direct_merge_commit_sha) {
        e.preventDefault();
        void selectCommit(branch.direct_merge_commit_sha);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    selectedCommitSha,
    graph,
    scene,
    size.width,
    size.height,
    selectCommit,
    setZoomPercent,
  ]);

  if (!graph) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center bg-slate-950 p-8 text-center">
        <div className="w-full max-w-lg rounded-xl border border-slate-800 bg-slate-900/70 p-8 shadow-2xl">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-lg bg-sky-500/10 text-sky-400">
            <FolderGit2 className="h-6 w-6" />
          </div>
          <h1 className="text-base font-semibold text-slate-100">
            GitMap — Branch &amp; Lineage Explorer
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-slate-400">
            Open any local Git repository to reconstruct deleted branch
            containers into horizontal swimlanes and inspect commit lineage
            without modifying <code className="text-slate-300">.git</code>.
          </p>
          <button
            type="button"
            onClick={onOpenRepo}
            disabled={loading}
            className="mt-5 inline-flex items-center gap-2 rounded-md bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
          >
            {loading ? "Opening Repository..." : "Open Local Repository"}
          </button>

          {recentRepos.length > 0 && (
            <div className="mt-6 border-t border-slate-800 pt-4 text-left">
              <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <Clock className="h-3.5 w-3.5" />
                Recent Repositories
              </div>
              <div className="space-y-1">
                {recentRepos.map((r) => (
                  <button
                    key={r.path}
                    type="button"
                    onClick={() => void openRepository(r.path)}
                    className="flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-xs transition hover:bg-slate-800/80"
                  >
                    <span className="font-medium text-slate-200">{r.name}</span>
                    <span className="max-w-[260px] truncate font-mono text-[11px] text-slate-500">
                      {r.path}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </main>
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
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={() => {
          dragRef.current.active = false;
          setIsDragging(false);
        }}
        onDoubleClick={handleDoubleClick}
        className={`h-full w-full ${
          isDragging
            ? "cursor-grabbing"
            : hoveredCommitSha
              ? "cursor-pointer"
              : "cursor-grab"
        }`}
      />

      {/* Minimap */}
      <div className="pointer-events-auto absolute bottom-3 left-3 overflow-hidden rounded-lg border border-slate-700/80 shadow-lg">
        <canvas
          ref={minimapRef}
          width={MINIMAP_W}
          height={MINIMAP_H}
          onPointerDown={handleMinimapPointerDown}
          onPointerMove={handleMinimapPointerMove}
          onPointerUp={endMinimapDrag}
          onPointerCancel={endMinimapDrag}
          style={{ width: MINIMAP_W, height: MINIMAP_H, touchAction: "none" }}
          className={`block ${minimapDrag ? "cursor-grabbing" : "cursor-grab"}`}
        />
      </div>

      {/* Fit & Legend */}
      <div className="absolute bottom-3 right-3 flex items-center gap-3 rounded-lg border border-slate-800 bg-slate-900/85 px-3 py-1.5 text-[11px] text-slate-300 backdrop-blur">
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-indigo-400" />
          Trunk
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-emerald-400" />
          Merged
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-amber-400" />
          Active
        </span>
        <button
          type="button"
          onClick={() => {
            const fitted = fitRectInViewport(scene.worldBounds, size.width, size.height, 48);
            setVp(fitted);
            setZoomPercent(fitted.zoom * 100);
          }}
          title="Fit graph (F)"
          className="ml-1 inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-700"
        >
          <Maximize2 className="h-3 w-3" />
          Fit
        </button>
      </div>
    </main>
  );
}
