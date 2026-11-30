export interface ViewportState {
  panX: number;
  panY: number;
  zoom: number;
}

export interface WorldRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The vertical scale never drops below this: zoomed out to a whole history (horizontally a
 * fraction of a percent), rows stay ~6px apart instead of collapsing into one line, so the
 * overview shows the history's shape. At ordinary zoom levels the two scales are the same.
 */
export const MIN_ZOOM_Y = 0.06;

/** The vertical scale for a (horizontal) zoom. */
export function zoomY(zoom: number): number {
  return Math.max(zoom, MIN_ZOOM_Y);
}

export function worldToScreen(
  vp: ViewportState,
  wx: number,
  wy: number,
): { x: number; y: number } {
  return {
    x: wx * vp.zoom + vp.panX,
    y: wy * zoomY(vp.zoom) + vp.panY,
  };
}

export function screenToWorld(
  vp: ViewportState,
  sx: number,
  sy: number,
): { x: number; y: number } {
  return {
    x: (sx - vp.panX) / vp.zoom,
    y: (sy - vp.panY) / zoomY(vp.zoom),
  };
}

export function getVisibleWorldRect(
  vp: ViewportState,
  viewWidth: number,
  viewHeight: number,
): WorldRect {
  const topLeft = screenToWorld(vp, 0, 0);
  const bottomRight = screenToWorld(vp, viewWidth, viewHeight);
  return {
    x: topLeft.x,
    y: topLeft.y,
    width: bottomRight.x - topLeft.x,
    height: bottomRight.y - topLeft.y,
  };
}

/**
 * Zoom range. Zoomed all the way out, a history of 200k commits (vscode) fits on screen (the map then
 * draws an overview, see `getLodLevel`); zoomed in, a commit's message reads comfortably.
 */
export const MIN_ZOOM = 0.00002;
export const MAX_ZOOM = 2.5;

export function zoomAtPoint(
  vp: ViewportState,
  screenX: number,
  screenY: number,
  nextZoom: number,
): ViewportState {
  const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
  const worldBefore = screenToWorld(vp, screenX, screenY);
  return {
    zoom: clamped,
    panX: screenX - worldBefore.x * clamped,
    panY: screenY - worldBefore.y * zoomY(clamped),
  };
}

export function fitRectInViewport(
  rect: WorldRect,
  viewWidth: number,
  viewHeight: number,
  padding = 56,
): ViewportState {
  if (viewWidth <= 0 || viewHeight <= 0 || rect.width <= 0 || rect.height <= 0) {
    return { panX: padding, panY: padding, zoom: 1 };
  }
  const availW = Math.max(100, viewWidth - padding * 2);
  const availH = Math.max(100, viewHeight - padding * 2);
  // Rows keep a minimum height on screen (`zoomY`), so a long history can fit by width alone.
  const byWidth = availW / rect.width;
  const fitsByWidth = rect.height * zoomY(byWidth) <= availH;
  const zoom = Math.max(
    MIN_ZOOM,
    Math.min(1.35, fitsByWidth ? byWidth : Math.min(byWidth, availH / rect.height)),
  );
  const zy = zoomY(zoom);
  // When even the minimum zoom can't fit the rect, centering would land in the middle of history
  // with the trunk (top row) off-screen. Anchor to the newest end (right) and the trunk (top).
  const panX =
    rect.width * zoom > availW
      ? viewWidth - padding - (rect.x + rect.width) * zoom
      : viewWidth / 2 - (rect.x + rect.width / 2) * zoom;
  const panY =
    rect.height * zy > availH
      ? padding - rect.y * zy
      : viewHeight / 2 - (rect.y + rect.height / 2) * zy;
  return { zoom, panX, panY };
}

/** Below this zoom the map is lines and dots: lane names and commit glyphs stop reading. */
export const READABLE_ZOOM = 0.3;
/** Zoom for the first view of a history too long to fit readably: commit messages show. */
const OPENING_DETAIL_ZOOM = 0.6;

/**
 * The first view of a repository (or of a new time window): the whole map when it fits at a
 * readable zoom, otherwise the newest history at a readable zoom, anchored to the right edge
 * and the trunk at the top. Fitting a long history would leave an unreadable sliver.
 */
export function openingView(
  rect: WorldRect,
  viewWidth: number,
  viewHeight: number,
  padding = 48,
): ViewportState {
  const fitted = fitRectInViewport(rect, viewWidth, viewHeight, padding);
  if (fitted.zoom >= READABLE_ZOOM) return fitted;
  const zoom = OPENING_DETAIL_ZOOM;
  const availH = viewHeight - padding * 2;
  return {
    zoom,
    panX: viewWidth - padding - (rect.x + rect.width) * zoom,
    panY:
      rect.height * zoomY(zoom) > availH
        ? padding - rect.y * zoomY(zoom)
        : viewHeight / 2 - (rect.y + rect.height / 2) * zoomY(zoom),
  };
}

/** Whether the whole rect is on screen. */
export function rectInView(
  vp: ViewportState,
  rect: WorldRect,
  viewWidth: number,
  viewHeight: number,
): boolean {
  const a = worldToScreen(vp, rect.x, rect.y);
  const b = worldToScreen(vp, rect.x + rect.width, rect.y + rect.height);
  return a.x >= -1 && a.y >= -1 && b.x <= viewWidth + 1 && b.y <= viewHeight + 1;
}

/**
 * Keeps the map's top and bottom in sensible places: when the world is taller than the view, no
 * empty band shows above its first row or below its last; when it is shorter, its top row stays
 * at the top instead of floating mid-screen. Horizontal position is left alone.
 */
export function clampVertical(
  vp: ViewportState,
  world: WorldRect,
  viewHeight: number,
  padding = 24,
): ViewportState {
  const zy = zoomY(vp.zoom);
  const top = padding - world.y * zy;
  const worldH = world.height * zy;
  if (worldH <= viewHeight - padding * 2) {
    return vp.panY === top ? vp : { ...vp, panY: top };
  }
  const bottom = viewHeight - padding - (world.y + world.height) * zy;
  const panY = Math.min(top, Math.max(bottom, vp.panY));
  return panY === vp.panY ? vp : { ...vp, panY };
}

export function centerOnWorldPoint(
  vp: ViewportState,
  wx: number,
  wy: number,
  viewWidth: number,
  viewHeight: number,
): ViewportState {
  return {
    ...vp,
    panX: viewWidth / 2 - wx * vp.zoom,
    panY: viewHeight / 2 - wy * zoomY(vp.zoom),
  };
}

export function rectsIntersect(a: WorldRect, b: WorldRect): boolean {
  return (
    a.x <= b.x + b.width &&
    a.x + a.width >= b.x &&
    a.y <= b.y + b.height &&
    a.y + a.height >= b.y
  );
}

/**
 * Pans as little as possible so a world point sits at least `margin` px inside a view of the
 * given size; returns `vp` itself when it already does. Used to keep the selected commit on
 * screen while a side panel slides in and narrows the map.
 */
export function keepPointInView(
  vp: ViewportState,
  wx: number,
  wy: number,
  viewWidth: number,
  viewHeight: number,
  margin: number,
): ViewportState {
  const { x, y } = worldToScreen(vp, wx, wy);
  const nudge = (s: number, extent: number) => {
    const m = Math.min(margin, extent / 2);
    if (s > extent - m) return extent - m - s;
    if (s < m) return m - s;
    return 0;
  };
  const dx = nudge(x, viewWidth);
  const dy = nudge(y, viewHeight);
  return dx === 0 && dy === 0 ? vp : { ...vp, panX: vp.panX + dx, panY: vp.panY + dy };
}
