import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { open } from "@tauri-apps/plugin-dialog";
import { AlertTriangle, Info, X } from "lucide-react";
import { useCallback, useEffect, type ReactNode } from "react";
import { BranchCanvas } from "./components/BranchCanvas";
import { BranchSidebar } from "./components/BranchSidebar";
import { CommandPalette } from "./components/CommandPalette";
import { LineageSpotlight } from "./components/LineageSpotlight";
import { Toolbar } from "./components/Toolbar";
import { TrunkSettingsModal } from "./components/TrunkSettingsModal";
import { IconButton } from "./components/ui/IconButton";
import { cx } from "./components/ui/styles";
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
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-canvas text-ink">
      <Toolbar onOpenRepo={handleOpenRepo} />

      {error && (
        <Banner tone="error" onDismiss={clearError}>
          {error}
        </Banner>
      )}

      {notice && (
        <Banner tone="notice" onDismiss={clearNotice}>
          {notice}
        </Banner>
      )}

      <div className="flex min-h-0 flex-1">
        <BranchSidebar />
        <BranchCanvas onOpenRepo={handleOpenRepo} />
        <LineageSpotlight />
      </div>

      <CommandPalette />
      <TrunkSettingsModal />
    </div>
  );
}

/** A slim strip under the toolbar for a failure (`error`) or an explanation (`notice`). */
function Banner({
  tone,
  onDismiss,
  children,
}: {
  tone: "error" | "notice";
  onDismiss: () => void;
  children: ReactNode;
}) {
  const Icon = tone === "error" ? AlertTriangle : Info;
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cx(
        "flex min-h-8 shrink-0 items-center gap-2.5 border-b py-1 pr-1.5 pl-3 text-[11.5px]",
        tone === "error"
          ? "border-diff-del-ink/25 bg-diff-del-bg text-diff-del-ink"
          : "border-hairline bg-elevated text-ink-secondary",
      )}
    >
      <Icon className={cx("h-3.5 w-3.5 shrink-0", tone === "notice" && "text-ink-muted")} />
      <span className="min-w-0 flex-1">{children}</span>
      <IconButton label="Dismiss" size="sm" onClick={onDismiss}>
        <X />
      </IconButton>
    </div>
  );
}

export default App;
