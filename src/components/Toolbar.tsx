import { FolderOpen, Search, ZoomIn, ZoomOut } from "lucide-react";
import type { TimeWindow } from "../types/gitmap";

interface ToolbarProps {
  repoName: string | null;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  timeWindow: TimeWindow;
  onTimeWindowChange: (window: TimeWindow) => void;
  zoomPercent: number;
  onZoomChange: (nextPercent: number) => void;
  onOpenRepo: () => void;
}

const TIME_WINDOWS: { id: TimeWindow; label: string }[] = [
  { id: "30d", label: "30D" },
  { id: "3m", label: "3M" },
  { id: "1y", label: "1Y" },
  { id: "all", label: "All" },
];

export function Toolbar({
  repoName,
  searchQuery,
  onSearchChange,
  timeWindow,
  onTimeWindowChange,
  zoomPercent,
  onZoomChange,
  onOpenRepo,
}: ToolbarProps) {
  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-slate-800 bg-slate-900/90 px-3">
      <button
        type="button"
        onClick={onOpenRepo}
        className="flex items-center gap-2 rounded-md border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
      >
        <FolderOpen className="h-3.5 w-3.5 text-sky-400" />
        <span>{repoName ? `Repo: ${repoName}` : "Open Repository"}</span>
      </button>

      <div className="relative flex-1 max-w-md">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search SHA, branch, PR #, message, author..."
          className="w-full rounded-md border border-slate-800 bg-slate-950/80 py-1.5 pl-8 pr-3 text-xs text-slate-200 placeholder-slate-500 outline-none transition focus:border-sky-500/60"
        />
      </div>

      <div className="flex items-center gap-2">
        <div className="flex items-center rounded-md border border-slate-800 bg-slate-950/60 p-0.5 text-xs">
          {TIME_WINDOWS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onTimeWindowChange(item.id)}
              className={`rounded px-2 py-1 font-medium transition ${
                timeWindow === item.id
                  ? "bg-slate-800 text-sky-300"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 rounded-md border border-slate-800 bg-slate-950/60 px-1.5 py-1 text-xs text-slate-300">
          <button
            type="button"
            onClick={() => onZoomChange(Math.max(25, zoomPercent - 15))}
            aria-label="Zoom out"
            className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="w-10 text-center font-mono text-[11px]">
            {zoomPercent}%
          </span>
          <button
            type="button"
            onClick={() => onZoomChange(Math.min(200, zoomPercent + 15))}
            aria-label="Zoom in"
            className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
}
