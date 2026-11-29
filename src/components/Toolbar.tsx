import {
  ChevronDown,
  FolderOpen,
  Moon,
  Search,
  Settings2,
  Sun,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useState } from "react";
import { useGitMapStore } from "../store/useGitMapStore";
import { DateRangePicker } from "./DateRangePicker";
import type { TimeWindow } from "../types/gitmap";

interface ToolbarProps {
  onOpenRepo: () => void;
}

const TIME_WINDOWS: { id: TimeWindow["kind"]; label: string; value: TimeWindow }[] = [
  { id: "days30", label: "30D", value: { kind: "days30" } },
  { id: "months3", label: "3M", value: { kind: "months3" } },
  { id: "year1", label: "1Y", value: { kind: "year1" } },
  { id: "all", label: "All", value: { kind: "all" } },
];

export function Toolbar({ onOpenRepo }: ToolbarProps) {
  const summary = useGitMapStore((s) => s.summary);
  const recentRepos = useGitMapStore((s) => s.recentRepos);
  const openRepository = useGitMapStore((s) => s.openRepository);
  const timeWindow = useGitMapStore((s) => s.timeWindow);
  const setTimeWindow = useGitMapStore((s) => s.setTimeWindow);
  const filters = useGitMapStore((s) => s.filters);
  const toggleFilter = useGitMapStore((s) => s.toggleFilter);
  const zoomPercent = useGitMapStore((s) => s.zoomPercent);
  const setZoomPercent = useGitMapStore((s) => s.setZoomPercent);
  const setPaletteOpen = useGitMapStore((s) => s.setPaletteOpen);
  const setTrunkSettingsOpen = useGitMapStore((s) => s.setTrunkSettingsOpen);
  const theme = useGitMapStore((s) => s.theme);
  const toggleTheme = useGitMapStore((s) => s.toggleTheme);

  const [switcherOpen, setSwitcherOpen] = useState(false);

  return (
    <header className="relative z-20 flex h-12 shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/90 px-3">
      {/* Repo Quick-Switcher */}
      <div className="relative flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setSwitcherOpen((o) => !o)}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-800"
        >
          <FolderOpen className="h-3.5 w-3.5 text-sky-400" />
          <span className="max-w-[160px] truncate">
            {summary ? summary.repo_name : "Open Repository"}
          </span>
          <ChevronDown className="h-3 w-3 text-slate-400" />
        </button>

        {switcherOpen && (
          <div className="absolute top-10 left-0 z-30 w-72 rounded-lg border border-slate-700 bg-slate-900 p-1.5 shadow-xl">
            <button
              type="button"
              onClick={() => {
                setSwitcherOpen(false);
                onOpenRepo();
              }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-sky-300 hover:bg-slate-800"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Open Local Folder...
            </button>
            {recentRepos.length > 0 && (
              <div className="mt-1 border-t border-slate-800 pt-1">
                <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Recent
                </div>
                {recentRepos.map((r) => (
                  <button
                    key={r.path}
                    type="button"
                    onClick={() => {
                      setSwitcherOpen(false);
                      void openRepository(r.path);
                    }}
                    className="flex w-full flex-col rounded-md px-2.5 py-1.5 text-left hover:bg-slate-800"
                  >
                    <span className="text-xs font-medium text-slate-200">
                      {r.name}
                    </span>
                    <span className="truncate font-mono text-[10px] text-slate-500">
                      {r.path}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {summary && (
          <button
            type="button"
            onClick={() => setTrunkSettingsOpen(true)}
            title="Trunk branch patterns"
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            <Settings2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Search trigger */}
      <button
        type="button"
        onClick={() => setPaletteOpen(true)}
        className="flex w-72 items-center justify-between rounded-md border border-slate-700 bg-slate-950/70 px-2.5 py-1 text-xs text-slate-400 hover:border-slate-600 hover:text-slate-200"
      >
        <span className="flex items-center gap-2">
          <Search className="h-3.5 w-3.5" />
          Search SHA, branch, PR #, author...
        </span>
        <kbd className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
          ⌘K
        </kbd>
      </button>

      {/* Right Controls: Declutter + Time Window + Zoom + Theme */}
      <div className="flex items-center gap-2">
        <div className="hidden items-center gap-1 rounded-md border border-slate-800 bg-slate-950/60 p-0.5 xl:flex">
          <button
            type="button"
            onClick={() => toggleFilter("groupLinear")}
            className={`rounded px-2 py-1 text-[11px] font-medium transition ${
              filters.groupLinear
                ? "bg-sky-500/20 text-sky-300"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            Group linear
          </button>
          <button
            type="button"
            onClick={() => toggleFilter("hideSyncMerges")}
            className={`rounded px-2 py-1 text-[11px] font-medium transition ${
              filters.hideSyncMerges
                ? "bg-sky-500/20 text-sky-300"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            Hide sync
          </button>
          <button
            type="button"
            onClick={() => toggleFilter("hideStale")}
            className={`rounded px-2 py-1 text-[11px] font-medium transition ${
              filters.hideStale
                ? "bg-sky-500/20 text-sky-300"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            Hide stale
          </button>
        </div>

        <div className="flex items-center rounded-md border border-slate-800 bg-slate-950 p-0.5">
          {TIME_WINDOWS.map((tw) => {
            const active = timeWindow.kind === tw.id;
            return (
              <button
                key={tw.id}
                type="button"
                onClick={() => void setTimeWindow(tw.value)}
                className={`rounded px-2 py-1 text-[11px] font-medium transition ${
                  active
                    ? "bg-sky-500/20 text-sky-300"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {tw.label}
              </button>
            );
          })}
          <DateRangePicker />
        </div>

        <div className="flex items-center gap-0.5 rounded-md border border-slate-800 bg-slate-950 px-1 py-0.5">
          <button
            type="button"
            onClick={() => setZoomPercent(zoomPercent - 15)}
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            aria-label="Zoom out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="w-10 text-center text-[11px] font-medium text-slate-300">
            {zoomPercent}%
          </span>
          <button
            type="button"
            onClick={() => setZoomPercent(zoomPercent + 15)}
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            aria-label="Zoom in"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>

        <button
          type="button"
          onClick={toggleTheme}
          title="Toggle light / dark theme"
          className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
        >
          {theme === "dark" ? (
            <Sun className="h-3.5 w-3.5" />
          ) : (
            <Moon className="h-3.5 w-3.5" />
          )}
        </button>
      </div>
    </header>
  );
}
