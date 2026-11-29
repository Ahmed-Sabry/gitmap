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

export function worldToScreen(
  vp: ViewportState,
  wx: number,
  wy: number,
): { x: number; y: number } {
  return {
    x: wx * vp.zoom + vp.panX,
    y: wy * vp.zoom + vp.panY,
  };
}

export function screenToWorld(
  vp: ViewportState,
  sx: number,
  sy: number,
): { x: number; y: number } {
  return {
    x: (sx - vp.panX) / vp.zoom,
    y: (sy - vp.panY) / vp.zoom,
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

export function zoomAtPoint(
  vp: ViewportState,
  screenX: number,
  screenY: number,
  nextZoom: number,
): ViewportState {
  const clamped = Math.max(0.2, Math.min(2.5, nextZoom));
  const worldBefore = screenToWorld(vp, screenX, screenY);
  return {
    zoom: clamped,
    panX: screenX - worldBefore.x * clamped,
    panY: screenY - worldBefore.y * clamped,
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
  const zoom = Math.max(0.2, Math.min(1.35, Math.min(availW / rect.width, availH / rect.height)));
  // When the minimum zoom still can't fit the rect, centering would land in the sparse middle
  // of history with the trunk (top row) off-screen. Anchor to the newest end (right) and the
  // trunk (top) instead.
  const panX =
    rect.width * zoom > availW
      ? viewWidth - padding - (rect.x + rect.width) * zoom
      : viewWidth / 2 - (rect.x + rect.width / 2) * zoom;
  const panY =
    rect.height * zoom > availH
      ? padding - rect.y * zoom
      : viewHeight / 2 - (rect.y + rect.height / 2) * zoom;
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
      rect.height * zoom > availH
        ? padding - rect.y * zoom
        : viewHeight / 2 - (rect.y + rect.height / 2) * zoom,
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
    panY: viewHeight / 2 - wy * vp.zoom,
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
