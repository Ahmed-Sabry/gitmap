import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { open } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect } from "react";
import { BranchCanvas } from "./components/BranchCanvas";
import { BranchSidebar } from "./components/BranchSidebar";
import { CommandPalette } from "./components/CommandPalette";
import { LineageSpotlight } from "./components/LineageSpotlight";
import { Toolbar } from "./components/Toolbar";
import { TrunkSettingsModal } from "./components/TrunkSettingsModal";
import { hasModKey } from "./platform";
import { useGitMapStore } from "./store/useGitMapStore";

export function App() {
  const openRepository = useGitMapStore((s) => s.openRepository);
  const loadRecentRepos = useGitMapStore((s) => s.loadRecentRepos);
  const refreshCurrentRepo = useGitMapStore((s) => s.refreshCurrentRepo);
  const error = useGitMapStore((s) => s.error);
  const clearError = useGitMapStore((s) => s.clearError);
  const theme = useGitMapStore((s) => s.theme);
  const notice = useGitMapStore((s) => s.notice);
  const clearNotice = useGitMapStore((s) => s.clearNotice);
  const isSidebarOpen = useGitMapStore((s) => s.isSidebarOpen);
  const toggleSidebar = useGitMapStore((s) => s.toggleSidebar);

  useEffect(() => {
    void loadRecentRepos();
  }, [loadRecentRepos]);

  // Panels follow the theme through CSS variables keyed on this attribute (index.css).
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // ⌘B / Ctrl+B collapses the branch index so the map gets the full width.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (hasModKey(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleSidebar]);

  // Listen to live .git watcher events
  useEffect(() => {
    const unlistenPromise = listen<string>("repo-changed", () => {
      void refreshCurrentRepo();
    });
    return () => {
      void unlistenPromise.then((fn) => fn());
    };
  }, [refreshCurrentRepo]);

  // Drag-and-drop repository folder onto window
  useEffect(() => {
    const webview = getCurrentWebviewWindow();
    const unlistenPromise = webview.onDragDropEvent((event) => {
      if (event.payload.type === "drop" && event.payload.paths.length > 0) {
        void openRepository(event.payload.paths[0]);
      }
    });
    return () => {
      void unlistenPromise.then((fn) => fn());
    };
  }, [openRepository]);

  const handleOpenRepo = useCallback(async () => {
    clearError();
    try {
      const selectedPath = await open({
        directory: true,
        multiple: false,
        title: "Open Local Git Repository",
      });
      if (selectedPath && typeof selectedPath === "string") {
        await openRepository(selectedPath);
      }
    } catch {
      // dialog cancelled or handled in store
    }
  }, [clearError, openRepository]);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      <Toolbar onOpenRepo={handleOpenRepo} />

      {error && (
        <div className="flex items-center justify-between border-b border-rose-500/40 bg-rose-950/60 px-4 py-2 text-xs text-rose-200">
          <span>{error}</span>
          <button
            type="button"
            onClick={clearError}
            className="text-rose-300 underline hover:text-rose-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {notice && (
        <div className="flex items-center justify-between border-b border-sky-500/30 bg-sky-950/50 px-4 py-2 text-xs text-sky-200">
          <span>{notice}</span>
          <button
            type="button"
            onClick={clearNotice}
            className="text-sky-300 underline hover:text-sky-100"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {isSidebarOpen && <BranchSidebar />}
        <BranchCanvas onOpenRepo={handleOpenRepo} />
        <LineageSpotlight />
      </div>

      <CommandPalette />
      <TrunkSettingsModal />
    </div>
  );
}

export default App;
