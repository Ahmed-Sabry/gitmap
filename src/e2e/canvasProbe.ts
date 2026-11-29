/**
 * The branch map is drawn on a canvas, so the e2e tests cannot find a commit in the DOM. In the
 * `e2e` build the canvas publishes where things are on screen through `window.__gitmapCanvas`;
 * tests use it to click and drag at real positions and to read the viewport back. Other builds
 * drop this code (`import.meta.env.MODE` is a compile-time constant).
 */

export interface CanvasProbe {
  /** Pan and zoom of the map. */
  viewport: { panX: number; panY: number; zoom: number };
  /** Size of the map canvas in CSS pixels. */
  size: { width: number; height: number };
  /** A commit's centre in page coordinates, or null when it is not drawn. */
  commitPoint: (sha: string) => { x: number; y: number } | null;
  /** SHAs of the drawn commits, in scene order. */
  commitShas: () => string[];
  /** Ids of the drawn lanes. */
  laneIds: () => string[];
  /** A point inside a lane's band, in page coordinates, away from its commits. */
  lanePoint: (branchId: string) => { x: number; y: number } | null;
  /** Ids of the lanes the hover highlight is on, and the hovered commit. */
  hovered: { commitSha: string | null; branchId: string | null };
  /** Incremented every time the map is painted. */
  frames: number;
}

declare global {
  interface Window {
    __gitmapCanvas?: CanvasProbe;
  }
}

export function publishCanvasProbe(probe: CanvasProbe) {
  window.__gitmapCanvas = probe;
}
