/**
 * Every user interaction GitMap supports. Each must be covered by at least one e2e test that
 * carries its tag (`test("…", { tag: ["@canvas.click-commit"] }, …)`); `npm run e2e:coverage`
 * fails when one is not. Add an entry here whenever the UI gains an interaction.
 */
export const INTERACTIONS = {
  // Start screen and opening repositories
  "start.open-dialog": "Choose a folder with the picker from the start screen",
  "start.open-dialog-cancel": "Cancel the folder picker",
  "start.open-recent": "Reopen a recent repository from the start screen",
  "start.remove-recent": "Remove a repository from the recent list",
  "start.open-error": "See why a folder could not be opened, and dismiss the message",
  "start.drag-drop": "Drag a folder over the window and drop it to open it",
  "start.controls-disabled": "Map controls are unavailable until a repository is open",
  "repo.switch-open-folder": "Open another folder from the repository switcher",
  "repo.switch-recent": "Switch to a recent repository from the repository switcher",
  "repo.live-reload": "The map updates when the repository changes on disk",
  "repo.load-progress": "See progress while a repository loads",
  "repo.remember-view": "Reopening a repository restores its time window, filters and panels",

  // Toolbar
  "toolbar.sidebar-toggle": "Collapse and expand the branch index with its button",
  "toolbar.theme": "Switch between the dark and light themes",
  "toolbar.time-window": "Pick a preset time window",
  "toolbar.date-range": "Apply, cancel or correct a custom date range",
  "toolbar.filters": "Toggle declutter filters and clear them",
  "trunk.edit": "Edit trunk patterns and rebuild the map",
  "trunk.dismiss": "Close the trunk patterns dialog without changes",

  // Search palette
  "palette.open": "Open search with the toolbar button or the shortcut",
  "palette.search": "Type to search commits and branches",
  "palette.keyboard": "Move through results with the arrow keys and open one with Enter",
  "palette.click": "Open a result with the mouse",
  "palette.dismiss": "Close search with Escape or a click outside",

  // Branch index
  "sidebar.filter": "Filter the branch index, clear it with Escape",
  "sidebar.select-branch": "Select a branch to inspect it and fly to it",
  "sidebar.group": "Expand and collapse a group of related branches",
  "sidebar.show-more": "Page through a long branch list",

  // Map
  "map.click-commit": "Select a commit by clicking it",
  "map.click-lane": "Select a branch by clicking its lane",
  "map.click-empty": "Clear the selection by clicking empty space",
  "map.pan": "Pan by dragging the map",
  "map.wheel": "Pan with the wheel or trackpad, zoom with Ctrl/⌘ + wheel or pinch",
  "map.double-click-lane": "Fit a lane by double-clicking it",
  "map.expand-run": "Expand and fold a grouped linear run",
  "map.hover-card": "Hover a commit to see its summary",
  "map.lane-labels": "Lane names stay readable at every zoom and when a lane starts off-screen",
  "map.context-menu": "Right-click a commit for copy and navigation actions",
  "map.keyboard": "Focus the map with Tab and move between commits with the keyboard",
  "map.announce": "Screen readers announce the selected commit",
  "map.history": "Go back and forward through selections",
  "map.touch": "Pan the map with touch or pen, and keep panning past its edge",

  // Keys
  "keys.arrows": "Move along a lane, to its fork and to its merge with the arrow keys",
  "keys.escape": "Close the lineage spotlight with Escape",
  "keys.fit": "Fit the map with F",
  "keys.sidebar": "Toggle the branch index with Ctrl/⌘ + B",
  "keys.help": "Show the keyboard shortcuts with ?",

  // HUD and minimap
  "hud.zoom": "Zoom in, out and reset with the map controls",
  "hud.fit": "Fit the map with the Fit button",
  "hud.legend": "Open the legend",
  "minimap.navigate": "Click or drag on the overview map to move the view",

  // Lineage spotlight
  "spotlight.close": "Close the spotlight with its close button",
  "spotlight.locate": "Locate a lane or commit from the lineage rail",
  "spotlight.diff": "Expand and collapse a changed file's diff",
  "spotlight.copy": "Copy a commit's SHA, message or branch name",
  "spotlight.select-branch": "Go from a selected commit up to its branch",

  // Branch inspector and Branch Review
  "branch.inspector": "See a selected branch's summary, lineage, relatives and latest commits",
  "branch.inspector-navigate": "Select a related branch or a commit from the branch inspector",
  "branch.review-open": "Open Branch Review from the inspector, the lane menu or R",
  "branch.review-overview": "Read a branch's story, diagram and connections in Branch Review",
  "branch.review-commits": "Filter a branch's commits and open one with its diffs in Branch Review",
  "branch.review-changes": "See everything a branch changed against its merge base, with diffs",
  "branch.review-close": "Leave Branch Review with Back to map, Show on map or Escape",

  // Layout
  "layout.narrow": "The map keeps a usable width in a small window",
} as const;

export type InteractionId = keyof typeof INTERACTIONS;

/** Builds the tag list for a test, checked against the registry at compile time. */
export function covers(...ids: InteractionId[]): { tag: string[] } {
  return { tag: ids.map((id) => `@${id}`) };
}
