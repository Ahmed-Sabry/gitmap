const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;

export const IS_MAC = /Mac|iPhone|iPad/.test(ua);

/** Running inside the Tauri webview, not a plain browser tab (e.g. `vite` dev or tests). */
export const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/**
 * The macOS window uses the overlay titlebar (tauri.conf.json), so the traffic lights float over
 * the toolbar's left edge and the toolbar itself is the window's drag handle.
 */
export const HAS_OVERLAY_TITLEBAR = IS_MAC && IS_TAURI;

/** The primary shortcut modifier as shown to the user. */
export const MOD_KEY = IS_MAC ? "⌘" : "Ctrl";

/** ⌘ on macOS, Ctrl elsewhere — the modifier for app shortcuts such as ⌘K and ⌘B. */
export function hasModKey(e: { metaKey: boolean; ctrlKey: boolean }): boolean {
  return IS_MAC ? e.metaKey : e.ctrlKey;
}
