import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  FolderOpen,
  Moon,
  PanelLeft,
  Search,
  Settings2,
  SlidersHorizontal,
  Sun,
} from "lucide-react";
import { useEffect, useState } from "react";
import { HAS_OVERLAY_TITLEBAR, IS_MAC, MOD_KEY } from "../platform";
import { useGitMapStore } from "../store/useGitMapStore";
import type { DeclutterFilters, TimeWindow } from "../types/gitmap";
import { DateRangePicker } from "./DateRangePicker";
import { IconButton } from "./ui/IconButton";
import { Kbd } from "./ui/Kbd";
import { Popover } from "./ui/Popover";
import { SegmentedControl, type SegmentedOption } from "./ui/SegmentedControl";
import { buttonClass, cx, FOCUS_RING } from "./ui/styles";

interface ToolbarProps {
  onOpenRepo: () => void;
}

type PresetKind = Exclude<TimeWindow["kind"], "custom">;

const TIME_WINDOWS: readonly SegmentedOption<PresetKind>[] = [
  { value: "days30", label: "30D", title: "Last 30 days" },
  { value: "months3", label: "3M", title: "Last 3 months" },
  { value: "year1", label: "1Y", title: "Last year" },
  { value: "all", label: "All", title: "All history" },
];

export const DECLUTTER_FILTERS: readonly {
  key: keyof DeclutterFilters;
  label: string;
  hint: string;
}[] = [
  {
    key: "groupLinear",
    label: "Group linear runs",
    hint: "Fold long branches down to their first and last commits",
  },
  {
    key: "hideSyncMerges",
    label: "Hide sync merges",
    hint: "Drop links for merges down from a parent branch, and pulls",
  },
  {
    key: "hideStale",
    label: "Hide stale branches",
    hint: "Leave out branches idle for 90+ days",
  },
];

const SECTION_LABEL =
  "px-2 pt-1.5 pb-1 font-mono text-[9.5px] font-medium tracking-[0.12em] text-ink-muted uppercase";

/**
 * True while the macOS traffic lights are drawn over the toolbar. They hide in fullscreen, so
 * the inset reserved for them goes too.
 */
function useTrafficLightInset(): boolean {
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    if (!HAS_OVERLAY_TITLEBAR) return;
    const win = getCurrentWindow();
    const sync = () => {
      win.isFullscreen().then(setFullscreen, () => {});
    };
    sync();
    const unlisten = win.onResized(sync);
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);
  return HAS_OVERLAY_TITLEBAR && !fullscreen;
}

/**
 * The slim 40px instrument bar. On macOS it doubles as the window titlebar: the bar and its
 * empty cells carry `data-tauri-drag-region` (Tauri only drags from the element under the
 * pointer, so each blank wrapper needs it), while the controls inside stay clickable.
 */
export function Toolbar({ onOpenRepo }: ToolbarProps) {
  const summary = useGitMapStore((s) => s.summary);
  const timeWindow = useGitMapStore((s) => s.timeWindow);
  const setTimeWindow = useGitMapStore((s) => s.setTimeWindow);
  const setPaletteOpen = useGitMapStore((s) => s.setPaletteOpen);
  const setTrunkSettingsOpen = useGitMapStore((s) => s.setTrunkSettingsOpen);
  const theme = useGitMapStore((s) => s.theme);
  const toggleTheme = useGitMapStore((s) => s.toggleTheme);
  const isSidebarOpen = useGitMapStore((s) => s.isSidebarOpen);
  const toggleSidebar = useGitMapStore((s) => s.toggleSidebar);

  const trafficLightInset = useTrafficLightInset();

  return (
    <header
      data-tauri-drag-region
      className={cx(
        "relative z-20 grid h-10 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(max-content,1fr)] items-center gap-3 border-b border-hairline bg-surface pr-2",
        trafficLightInset ? "pl-[78px]" : "pl-2",
      )}
    >
      <div data-tauri-drag-region className="flex min-w-0 items-center gap-1">
        <IconButton
          label="Toggle branch index"
          title={`Branch index (${MOD_KEY}B)`}
          active={isSidebarOpen && summary !== null}
          disabled={!summary}
          onClick={toggleSidebar}
        >
          <PanelLeft />
        </IconButton>
        <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-hairline-strong" />
        <RepoSwitcher onOpenRepo={onOpenRepo} />
        {summary && <HistoryButtons />}
        {summary && (
          <IconButton
            label="Trunk branch patterns"
            onClick={() => setTrunkSettingsOpen(true)}
          >
            <Settings2 />
          </IconButton>
        )}
      </div>

      <button
        type="button"
        onClick={() => setPaletteOpen(true)}
        className={cx(
          "flex h-7 w-[clamp(180px,26vw,340px)] items-center gap-2 rounded-[6px] border border-hairline bg-canvas/60 pr-1 pl-2.5 text-[11px] text-ink-muted transition-colors",
          "hover:border-hairline-strong hover:text-ink-secondary",
          FOCUS_RING,
        )}
      >
        <Search className="h-3.5 w-3.5 shrink-0" />
        <span className="flex-1 truncate text-left">Search commits, branches, authors…</span>
        <Kbd keys={[MOD_KEY, "K"]} />
      </button>

      <div data-tauri-drag-region className="flex items-center justify-end gap-1.5">
        <SegmentedControl
          label="Time window"
          options={summary ? TIME_WINDOWS : TIME_WINDOWS.map((o) => ({ ...o, disabled: true }))}
          value={timeWindow.kind === "custom" ? null : timeWindow.kind}
          onChange={(kind) => void setTimeWindow({ kind })}
        />
        <DateRangePicker />
        <span aria-hidden className="mx-0.5 h-4 w-px bg-hairline-strong" />
        <FiltersPopover />
        <IconButton
          label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          onClick={toggleTheme}
        >
          {theme === "dark" ? <Sun /> : <Moon />}
        </IconButton>
      </div>
    </header>
  );
}

/** Back and forward through selected commits, like a browser. */
function HistoryButtons() {
  const canBack = useGitMapStore((s) => s.historyIndex > 0);
  const canForward = useGitMapStore((s) => s.historyIndex < s.history.length - 1);
  const goBack = useGitMapStore((s) => s.goBack);
  const goForward = useGitMapStore((s) => s.goForward);
  return (
    <>
      <IconButton
        label="Back"
        title={`Back (${IS_MAC ? "⌘[" : "Alt+←"})`}
        disabled={!canBack}
        onClick={() => void goBack()}
      >
        <ArrowLeft />
      </IconButton>
      <IconButton
        label="Forward"
        title={`Forward (${IS_MAC ? "⌘]" : "Alt+→"})`}
        disabled={!canForward}
        onClick={() => void goForward()}
      >
        <ArrowRight />
      </IconButton>
    </>
  );
}

function RepoSwitcher({ onOpenRepo }: { onOpenRepo: () => void }) {
  const summary = useGitMapStore((s) => s.summary);
  const recentRepos = useGitMapStore((s) => s.recentRepos);
  const openRepository = useGitMapStore((s) => s.openRepository);

  return (
    <Popover
      label="Repositories"
      className="min-w-0"
      panelClassName="w-80 p-1"
      trigger={(props, open) => (
        <button
          type="button"
          {...props}
          className={cx(
            "inline-flex h-7 min-w-0 max-w-[240px] items-center gap-1.5 rounded-[5px] px-2 text-[12px] font-medium text-ink transition-colors hover:bg-hover",
            open && "bg-hover",
            FOCUS_RING,
          )}
        >
          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
          <span className="truncate">{summary ? summary.repo_name : "Open repository"}</span>
          <ChevronDown className="h-3 w-3 shrink-0 text-ink-muted" />
        </button>
      )}
    >
      {(close) => (
        <>
          <button
            type="button"
            onClick={() => {
              close();
              onOpenRepo();
            }}
            className={cx(buttonClass("ghost"), "w-full justify-start px-2 text-ink")}
          >
            <FolderOpen className="h-3.5 w-3.5 text-ink-muted" />
            Open local folder…
          </button>
          {recentRepos.length > 0 && (
            <div className="mt-1 border-t border-hairline pt-1">
              <div className={SECTION_LABEL}>Recent</div>
              {recentRepos.map((r) => {
                const current = r.path === summary?.repo_path;
                return (
                  <button
                    key={r.path}
                    type="button"
                    aria-current={current || undefined}
                    onClick={() => {
                      close();
                      if (!current) void openRepository(r.path);
                    }}
                    className={cx(
                      "flex w-full items-center gap-2 rounded-[5px] px-2 py-1.5 text-left transition-colors hover:bg-hover",
                      FOCUS_RING,
                    )}
                  >
                    <span
                      aria-hidden
                      className={cx(
                        "h-1.5 w-1.5 shrink-0 rounded-full",
                        current ? "bg-accent" : "bg-transparent",
                      )}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12px] font-medium text-ink">
                        {r.name}
                      </span>
                      <span className="block truncate font-mono text-[10px] text-ink-muted">
                        {r.path}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}
    </Popover>
  );
}

export function FiltersPopover() {
  const filters = useGitMapStore((s) => s.filters);
  const toggleFilter = useGitMapStore((s) => s.toggleFilter);
  const hasRepo = useGitMapStore((s) => s.summary !== null);
  const activeKeys = DECLUTTER_FILTERS.filter((f) => filters[f.key]).map((f) => f.key);

  return (
    <Popover
      label="Declutter filters"
      align="end"
      panelClassName="w-72 p-1"
      trigger={(props, open) => (
        <button
          type="button"
          {...props}
          aria-label={
            activeKeys.length > 0 ? `Filters, ${activeKeys.length} active` : "Filters"
          }
          disabled={!hasRepo}
          className={cx(
            "inline-flex h-7 items-center gap-1.5 rounded-[5px] px-2 text-[11px] font-medium transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-40",
            activeKeys.length > 0 || open ? "text-ink" : "text-ink-secondary",
            open && "bg-hover",
            FOCUS_RING,
          )}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          Filters
          {activeKeys.length > 0 && (
            <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-[3px] bg-accent/15 px-1 font-mono text-[10px] leading-none text-accent">
              {activeKeys.length}
            </span>
          )}
        </button>
      )}
    >
      <div className="flex items-center justify-between">
        <div className={SECTION_LABEL}>Declutter</div>
        {activeKeys.length > 0 && (
          <button
            type="button"
            onClick={() => activeKeys.forEach(toggleFilter)}
            className={cx(buttonClass("ghost"), "h-6 px-2 text-[10.5px]")}
          >
            Reset
          </button>
        )}
      </div>
      {DECLUTTER_FILTERS.map((f) => {
        const on = filters[f.key];
        return (
          <button
            key={f.key}
            type="button"
            role="switch"
            aria-checked={on}
            onClick={() => toggleFilter(f.key)}
            className={cx(
              "flex w-full items-start gap-2.5 rounded-[5px] px-2 py-1.5 text-left transition-colors hover:bg-hover",
              FOCUS_RING,
            )}
          >
            <span
              aria-hidden
              className={cx(
                "mt-px inline-flex h-3.5 w-6 shrink-0 items-center rounded-full border p-px transition-colors",
                on ? "border-accent bg-accent" : "border-hairline-strong bg-canvas",
              )}
            >
              <span
                className={cx(
                  "h-2.5 w-2.5 rounded-full transition-transform duration-150",
                  on ? "translate-x-2.5 bg-elevated" : "bg-ink-muted",
                )}
              />
            </span>
            <span className="min-w-0">
              <span className="block text-[12px] leading-4 text-ink">{f.label}</span>
              <span className="block text-[11px] leading-4 text-ink-muted">{f.hint}</span>
            </span>
          </button>
        );
      })}
    </Popover>
  );
}
