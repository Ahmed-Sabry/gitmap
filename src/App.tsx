import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { open } from "@tauri-apps/plugin-dialog";
import { AlertTriangle, FolderOpen, Info, X } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { BranchCanvas } from "./components/BranchCanvas";
import { BranchReviewView } from "./components/BranchReview";
import { BranchSidebar } from "./components/BranchSidebar";
import { CommandPalette } from "./components/CommandPalette";
import { LineageSpotlight } from "./components/LineageSpotlight";
import { Toolbar } from "./components/Toolbar";
import { ShortcutsDialog } from "./components/ShortcutsDialog";
import { Toast } from "./components/Toast";
import { TrunkSettingsModal } from "./components/TrunkSettingsModal";
import { IconButton } from "./components/ui/IconButton";
import { cx, FOCUS_RING } from "./components/ui/styles";
import { friendlyError } from "./errorMessages";
import { hasModKey } from "./platform";
import { useGitMapStore } from "./store/useGitMapStore";

/** Widths of the branch index and the lineage spotlight (w-60, w-88) and the smallest map. */
const SIDEBAR_W = 240;
const SPOTLIGHT_W = 352;
const MIN_MAP_W = 560;

export function App() {
  const openRepository = useGitMapStore((s) => s.openRepository);
  const loadRecentRepos = useGitMapStore((s) => s.loadRecentRepos);
  const refreshCurrentRepo = useGitMapStore((s) => s.refreshCurrentRepo);
  const error = useGitMapStore((s) => s.error);
  const clearError = useGitMapStore((s) => s.clearError);
  const errorPath = useGitMapStore((s) => s.errorPath);
  const recentRepos = useGitMapStore((s) => s.recentRepos);
  const removeRecentRepo = useGitMapStore((s) => s.removeRecentRepo);
  const theme = useGitMapStore((s) => s.theme);
  const notice = useGitMapStore((s) => s.notice);
  const clearNotice = useGitMapStore((s) => s.clearNotice);
  const toggleSidebar = useGitMapStore((s) => s.toggleSidebar);
  const loadSettings = useGitMapStore((s) => s.loadSettings);
  const autoCollapseSidebar = useGitMapStore((s) => s.autoCollapseSidebar);
  // The right-hand sheet: the lineage spotlight for a commit, the inspector for a branch.
  const spotlightOpen = useGitMapStore((s) => s.selectedCommitSha !== null || s.selectedBranchId !== null);
  const goBack = useGitMapStore((s) => s.goBack);
  const reviewOpen = useGitMapStore((s) => s.reviewBranchId !== null);
  const setShortcutsOpen = useGitMapStore((s) => s.setShortcutsOpen);
  const goForward = useGitMapStore((s) => s.goForward);
  // Paths being dragged over the window, or null when nothing is.
  const [dragPaths, setDragPaths] = useState<string[] | null>(null);

  useEffect(() => {
    void loadRecentRepos();
    void loadSettings();
  }, [loadRecentRepos, loadSettings]);

  // In a narrow window the branch index steps aside while the lineage spotlight is open, so the
  // map keeps a usable width, and comes back when the spotlight closes or the window grows.
  useEffect(() => {
    const check = () => {
      const roomy = window.innerWidth - SIDEBAR_W - SPOTLIGHT_W >= MIN_MAP_W;
      autoCollapseSidebar(spotlightOpen && !roomy);
    };
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, [spotlightOpen, autoCollapseSidebar]);

  // Panels follow the theme through CSS variables keyed on this attribute (index.css).
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // ⌘B / Ctrl+B collapses the branch index so the map gets the full width. Back and forward
  // through selected commits: Alt+←/→ everywhere, ⌘[ / ⌘] on macOS, and the mouse's side buttons.
  useEffect(() => {
    const inField = (t: EventTarget | null) =>
      t instanceof Element && !!t.closest("input, textarea, select, [contenteditable='true']");
    const onKeyDown = (e: KeyboardEvent) => {
      if (hasModKey(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        toggleSidebar();
        return;
      }
      if (inField(e.target)) return;
      if (e.key === "?" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      const back =
        (e.altKey && !e.metaKey && !e.ctrlKey && e.key === "ArrowLeft") ||
        (hasModKey(e) && !e.altKey && e.key === "[");
      const forward =
        (e.altKey && !e.metaKey && !e.ctrlKey && e.key === "ArrowRight") ||
        (hasModKey(e) && !e.altKey && e.key === "]");
      if (back || forward) {
        e.preventDefault();
        void (back ? goBack() : goForward());
      }
    };
    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) {
        e.preventDefault();
        void (e.button === 3 ? goBack() : goForward());
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [toggleSidebar, goBack, goForward, setShortcutsOpen]);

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
      const { payload } = event;
      if (payload.type === "enter") {
        setDragPaths(payload.paths.length > 0 ? payload.paths : null);
      } else if (payload.type === "leave") {
        setDragPaths(null);
      } else if (payload.type === "drop") {
        setDragPaths(null);
        if (payload.paths.length > 0) void openRepository(payload.paths[0]);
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
        <ErrorBanner
          error={error}
          path={errorPath}
          isRecent={errorPath !== null && recentRepos.some((r) => r.path === errorPath)}
          onChooseAnother={() => void handleOpenRepo()}
          onRemoveRecent={() => errorPath && void removeRecentRepo(errorPath)}
          onDismiss={clearError}
        />
      )}

      {notice && (
        <Banner tone="notice" onDismiss={clearNotice}>
          {notice}
        </Banner>
      )}

      <div className="relative flex min-h-0 flex-1">
        {/* Branch Review covers the map area; the map underneath is out of reach meanwhile. */}
        <div className="flex min-h-0 min-w-0 flex-1" inert={reviewOpen}>
          <BranchSidebar />
          <BranchCanvas onOpenRepo={handleOpenRepo} />
          <LineageSpotlight />
        </div>
        <BranchReviewView />
      </div>

      <CommandPalette />
      <TrunkSettingsModal />
      <ShortcutsDialog />
      <Toast />
      {dragPaths && <DropFrame paths={dragPaths} />}
    </div>
  );
}

function ErrorBanner({
  error,
  path,
  isRecent,
  onChooseAnother,
  onRemoveRecent,
  onDismiss,
}: {
  error: string;
  path: string | null;
  isRecent: boolean;
  onChooseAnother: () => void;
  onRemoveRecent: () => void;
  onDismiss: () => void;
}) {
  const e = friendlyError(error, path);
  const action = "h-6 shrink-0 rounded-[4px] px-2 text-[11px] font-medium underline-offset-2 hover:bg-diff-del-ink/10 hover:underline";
  return (
    <Banner
      tone="error"
      onDismiss={onDismiss}
      actions={
        <>
          {isRecent && (
            <button type="button" onClick={onRemoveRecent} className={cx(action, FOCUS_RING)}>
              Remove from recent
            </button>
          )}
          {e.canChooseAnother && (
            <button type="button" onClick={onChooseAnother} className={cx(action, FOCUS_RING)}>
              Choose another folder
            </button>
          )}
        </>
      }
    >
      <span>{e.title}</span>
      {e.detail && <span className="ml-2 font-mono text-[10.5px]">{e.detail}</span>}
    </Banner>
  );
}

/** A slim strip under the toolbar for a failure (`error`) or an explanation (`notice`). */
function Banner({
  tone,
  onDismiss,
  actions,
  children,
}: {
  tone: "error" | "notice";
  onDismiss: () => void;
  actions?: ReactNode;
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
      {actions}
      <IconButton label="Dismiss" size="sm" onClick={onDismiss}>
        <X />
      </IconButton>
    </div>
  );
}

/**
 * A full-window target frame while a folder is dragged over GitMap. Purely visual: the drop
 * itself arrives through the webview's drag-drop event, so the frame never takes pointer events.
 */
function DropFrame({ paths }: { paths: string[] }) {
  const name = paths[0].replace(/[\\/]+$/, "").split(/[\\/]/).pop() || paths[0];
  return (
    <div
      aria-hidden
      data-testid="drop-frame"
      className="pointer-events-none fixed inset-0 z-[60] bg-canvas/55 p-2"
    >
      <div className="flex h-full w-full items-center justify-center rounded-[8px] border border-dashed border-accent bg-accent/[0.04]">
        <div className="flex items-center gap-2.5 rounded-[6px] border border-hairline-strong bg-elevated px-3.5 py-2.5 shadow-[0_12px_32px_-12px_rgb(0_0_0/0.45)]">
          <FolderOpen className="h-4 w-4 shrink-0 text-accent" />
          <div className="flex min-w-0 flex-col">
            <span className="text-[12px] font-medium text-ink">Drop to open repository</span>
            <span className="max-w-[320px] truncate font-mono text-[10.5px] text-ink-muted">
              {name}
              {paths.length > 1 && ` + ${paths.length - 1} more (first folder opens)`}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

export default App;
