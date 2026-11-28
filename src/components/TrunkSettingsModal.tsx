import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { useGitMapStore } from "../store/useGitMapStore";

export function TrunkSettingsModal() {
  const isOpen = useGitMapStore((s) => s.isTrunkSettingsOpen);
  const setOpen = useGitMapStore((s) => s.setTrunkSettingsOpen);
  const summary = useGitMapStore((s) => s.summary);
  const setTrunkPatterns = useGitMapStore((s) => s.setTrunkPatterns);

  const [value, setValue] = useState("");

  useEffect(() => {
    if (isOpen && summary) {
      setValue(summary.trunk_patterns.join(", "));
    }
  }, [isOpen, summary]);

  if (!isOpen || !summary) return null;

  const handleSave = () => {
    const patterns = value
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (patterns.length > 0) {
      void setTrunkPatterns(patterns);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-md rounded-xl border border-slate-700 bg-slate-900 p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-100">
            Trunk / Mainline Branch Patterns
          </h2>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mb-3 text-xs text-slate-400">
          Comma-separated branch patterns anchored as continuous horizontal
          spines (supports <code className="text-slate-300">*</code> wildcards).
        </p>

        <input
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
          placeholder="main, master, develop, trunk, release/*"
        />

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-md border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="rounded-md bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400"
          >
            Reconstruct Graph
          </button>
        </div>
      </div>
    </div>
  );
}
