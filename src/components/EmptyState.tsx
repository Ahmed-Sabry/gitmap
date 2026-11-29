import { FolderOpen, X } from "lucide-react";
import type { LoadStage } from "../store/useGitMapStore";
import type { RecentRepo } from "../types/gitmap";
import { LoadProgress } from "./LoadingOverlay";
import { IconButton } from "./ui/IconButton";
import { cx, FOCUS_RING } from "./ui/styles";

export interface EmptyStateProps {
  loading: boolean;
  recentRepos: readonly RecentRepo[];
  onOpenRepo: () => void;
  onOpenRecent: (path: string) => void;
  onRemoveRecent?: (path: string) => void;
  loadStage?: LoadStage | null;
  /** For tests; defaults to the current time. */
  now?: number;
}

/** "3m ago", "5h ago", "2d ago", then a short date. */
export function formatOpened(ms: number, now: number): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86_400 * 14) return `${Math.floor(s / 86_400)}d ago`;
  const d = new Date(ms);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

/** The welcome sheet: drafting-grid backdrop, schematic map, drop target and recent ledger. */
export function EmptyState({
  loading,
  recentRepos,
  onOpenRepo,
  onOpenRecent,
  onRemoveRecent,
  loadStage,
  now,
}: EmptyStateProps) {
  const at = now ?? Date.now();
  return (
    <main className="relative flex flex-1 flex-col items-center justify-center overflow-hidden bg-canvas px-8 py-12">
      <DraftingBackdrop />

      <div className="relative z-10 w-full max-w-[560px]">
        {/* Soft wash so the schematic never runs behind the text. */}
        <div
          aria-hidden
          className="pointer-events-none absolute -inset-x-24 -inset-y-20 -z-10"
          style={{ background: "radial-gradient(closest-side, var(--bg-canvas) 55%, transparent)" }}
        />
        <header className="flex items-center gap-3">
          <Mark />
          <div>
            <h1 className="text-[22px] leading-none font-semibold tracking-[-0.01em] text-ink">GitMap</h1>
            <p className="mt-1.5 font-mono text-[10px] tracking-[0.16em] text-ink-muted uppercase">
              Branch &amp; lineage atlas
            </p>
          </div>
        </header>

        <p className="mt-5 max-w-[46ch] text-[13px] leading-relaxed text-ink-secondary">
          Reconstructs deleted branches into corridors and traces where every commit came from and
          where it landed — read-only, without touching <code className="text-ink">.git</code>.
        </p>

        <button
          type="button"
          onClick={onOpenRepo}
          disabled={loading}
          aria-busy={loading}
          className={cx(
            "group mt-7 flex w-full items-center gap-4 rounded-[6px] border border-dashed border-hairline-strong bg-surface/70 px-5 py-5 text-left transition-colors",
            "hover:border-accent/60 hover:bg-surface disabled:cursor-progress disabled:opacity-70",
            FOCUS_RING,
          )}
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[5px] border border-hairline-strong bg-elevated text-ink-secondary transition-colors group-hover:text-accent">
            <FolderOpen className="h-4 w-4" />
          </span>
          <span className="flex-1">
            <span className="block text-[13px] font-medium text-ink">
              {loading ? "Opening repository…" : "Drop a repository folder here"}
            </span>
            <span className="mt-0.5 block text-[11.5px] text-ink-muted">
              or click to choose a local Git working tree
            </span>
          </span>
        </button>

        {loading && loadStage && (
          <div className="mt-4">
            <LoadProgress stage={loadStage} />
          </div>
        )}

        {recentRepos.length > 0 && (
          <section className="mt-8" aria-labelledby="gm-recent-heading">
            <h2
              id="gm-recent-heading"
              className="mb-2 font-mono text-[10px] tracking-[0.14em] text-ink-muted uppercase"
            >
              Recent
            </h2>
            <ul className="border-t border-hairline">
              {recentRepos.map((r) => (
                <li key={r.path} className="group/recent flex items-center border-b border-hairline">
                  <button
                    type="button"
                    onClick={() => onOpenRecent(r.path)}
                    disabled={loading}
                    className={cx(
                      "grid min-w-0 flex-1 grid-cols-[minmax(0,10rem)_minmax(0,1fr)_auto] items-baseline gap-4 px-1 py-2 text-left transition-colors hover:bg-hover/60 disabled:opacity-60",
                      FOCUS_RING,
                    )}
                  >
                    <span className="truncate text-[12.5px] font-medium text-ink">{r.name}</span>
                    <span className="truncate font-mono text-[11px] text-ink-muted" title={r.path}>
                      {r.path}
                    </span>
                    <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                      {formatOpened(r.lastOpened, at)}
                    </span>
                  </button>
                  {onRemoveRecent && (
                    <IconButton
                      label={`Remove ${r.name} from recent`}
                      size="sm"
                      onClick={() => onRemoveRecent(r.path)}
                      className="ml-1 opacity-0 group-hover/recent:opacity-100 focus-visible:opacity-100"
                    >
                      <X />
                    </IconButton>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </main>
  );
}

/** The lockup mark: a trunk with one turnout and a station. */
function Mark() {
  return (
    <svg aria-hidden width="36" height="36" viewBox="0 0 36 36" className="shrink-0">
      <rect x="0.5" y="0.5" width="35" height="35" rx="6" fill="var(--bg-elevated)" stroke="var(--border-strong)" />
      <line x1="7" y1="12" x2="29" y2="12" stroke="var(--signal-trunk)" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M11 12 C 17 12, 15 24, 21 24 L 29 24" fill="none" stroke="var(--signal-merged)" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="11" cy="12" r="3" fill="var(--bg-elevated)" stroke="var(--signal-trunk)" strokeWidth="1.75" />
      <circle cx="25" cy="24" r="3" fill="var(--accent)" stroke="var(--bg-elevated)" strokeWidth="1.5" />
    </svg>
  );
}

/** Dot grid plus a faint schematic branch map, faded towards the edges. */
function DraftingBackdrop() {
  const mask = "radial-gradient(ellipse 75% 70% at 50% 50%, black 30%, transparent 100%)";
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      <div
        className="absolute inset-0"
        style={{
          backgroundImage:
            "radial-gradient(circle at center, color-mix(in oklab, var(--ink-primary) 11%, transparent) 1px, transparent 1.5px)",
          backgroundSize: "24px 24px",
          backgroundPosition: "12px 12px",
          maskImage: mask,
          WebkitMaskImage: mask,
        }}
      />
      <svg
        className="absolute inset-0 h-full w-full opacity-[0.5]"
        viewBox="0 0 1200 800"
        preserveAspectRatio="xMidYMid slice"
        style={{ maskImage: mask, WebkitMaskImage: mask }}
      >
        <defs>
          <pattern id="gm-empty-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
            <line x1="0" y1="0" x2="0" y2="8" stroke="var(--signal-merged)" strokeOpacity="0.25" />
          </pattern>
        </defs>
        <g fill="none" strokeLinecap="round">
          {/* trunk */}
          <line x1="-20" y1="168" x2="1220" y2="168" stroke="var(--signal-trunk)" strokeOpacity="0.55" strokeWidth="3" />
          {/* merged branch */}
          <path d="M120 168 C 200 168, 190 264, 270 264 L 520 264 C 600 264, 590 168, 670 168" stroke="var(--signal-merged)" strokeOpacity="0.5" strokeWidth="2.5" />
          {/* ghost branch */}
          <rect x="560" y="340" width="300" height="48" rx="4" fill="url(#gm-empty-hatch)" stroke="var(--signal-merged)" strokeOpacity="0.35" strokeDasharray="6 4" />
          <path d="M470 168 C 540 168, 520 364, 590 364 L 830 364 C 900 364, 900 168, 970 168" stroke="var(--signal-merged)" strokeOpacity="0.35" strokeWidth="2.5" />
          {/* active branch */}
          <path d="M880 168 C 950 168, 930 520, 1000 520 L 1240 520" stroke="var(--signal-active)" strokeOpacity="0.5" strokeWidth="2.5" />
          {/* sync back */}
          <path d="M1060 168 C 1120 168, 1100 520, 1150 520" stroke="var(--signal-stale)" strokeOpacity="0.45" strokeWidth="1.75" strokeDasharray="6 5" />
          {/* stale branch */}
          <path d="M260 168 C 320 168, 300 620, 360 620 L 520 620" stroke="var(--signal-stale)" strokeOpacity="0.4" strokeWidth="2.5" />
        </g>
        <g strokeWidth="2" fill="var(--bg-canvas)">
          {[60, 120, 200, 330, 470, 560, 670, 760, 880, 970, 1060, 1140].map((x) => (
            <circle key={x} cx={x} cy="168" r="6" stroke="var(--signal-trunk)" strokeOpacity="0.6" />
          ))}
          {[300, 380, 460].map((x) => (
            <circle key={x} cx={x} cy="264" r="5.5" stroke="var(--signal-merged)" strokeOpacity="0.55" />
          ))}
          {[640, 730].map((x) => (
            <circle key={x} cx={x} cy="364" r="5.5" stroke="var(--signal-merged)" strokeOpacity="0.4" />
          ))}
          {[1040, 1110, 1180].map((x) => (
            <circle key={x} cx={x} cy="520" r="5.5" stroke="var(--signal-active)" strokeOpacity="0.55" />
          ))}
          {[400, 470].map((x) => (
            <circle key={x} cx={x} cy="620" r="5.5" stroke="var(--signal-stale)" strokeOpacity="0.45" />
          ))}
        </g>
      </svg>
    </div>
  );
}
