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
