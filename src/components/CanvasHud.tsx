import { Keyboard, Map as MapIcon, Maximize2, Minus, Plus } from "lucide-react";
import { MAX_ZOOM, MIN_ZOOM } from "../canvas/viewport";
import { useGitMapStore } from "../store/useGitMapStore";
import type { ReactNode } from "react";
import { IconButton } from "./ui/IconButton";
import { Kbd } from "./ui/Kbd";
import { Popover } from "./ui/Popover";
import { cx, FOCUS_RING } from "./ui/styles";

export interface CanvasHudProps {
  zoomPercent: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetZoom: () => void;
  onFit: () => void;
  className?: string;
}

const TEXT_BUTTON = cx(
  "inline-flex h-7 items-center gap-1.5 rounded-[5px] px-2 text-[11px] font-medium text-ink-secondary transition-colors hover:bg-hover hover:text-ink",
  FOCUS_RING,
);

function Divider() {
  return <span aria-hidden className="mx-0.5 h-4 w-px bg-hairline-strong" />;
}

/** Floating instrument bar for the map: zoom, fit, and a glyph legend. */
export function CanvasHud({
  zoomPercent,
  onZoomIn,
  onZoomOut,
  onResetZoom,
  onFit,
  className,
}: CanvasHudProps) {
  return (
    <div
      role="toolbar"
      aria-label="Map controls"
      className={cx(
        "flex items-center gap-px rounded-[6px] border border-hairline-strong bg-elevated/90 p-0.5 shadow-[0_8px_24px_-12px_rgb(0_0_0/0.4)] backdrop-blur",
        className,
      )}
    >
      <IconButton label="Zoom out" onClick={onZoomOut} disabled={zoomPercent <= MIN_ZOOM * 100 * 1.001}>
        <Minus />
      </IconButton>
      <button
        type="button"
        onClick={onResetZoom}
        title="Reset zoom to 100%"
        aria-label={`Zoom ${formatZoom(zoomPercent)}%, reset to 100%`}
        className={cx(TEXT_BUTTON, "w-12 justify-center px-0 font-mono tabular-nums text-ink")}
      >
        {formatZoom(zoomPercent)}%
      </button>
      <IconButton label="Zoom in" onClick={onZoomIn} disabled={zoomPercent >= MAX_ZOOM * 100 * 0.999}>
        <Plus />
      </IconButton>
      <Divider />
      <button type="button" onClick={onFit} title="Fit graph (F)" className={TEXT_BUTTON}>
        <Maximize2 className="h-3 w-3" />
        Fit
        <Kbd>F</Kbd>
      </button>
      <Divider />
      <Popover
        label="Map legend"
        side="top"
        align="end"
        panelClassName="w-72 p-3"
        trigger={(props, open) => (
          <button
            type="button"
            {...props}
            className={cx(TEXT_BUTTON, open && "bg-hover text-ink")}
          >
            <MapIcon className="h-3 w-3" />
            Legend
          </button>
        )}
      >
        <Legend />
      </Popover>
      <ShortcutsButton />
    </div>
  );
}

function ShortcutsButton() {
  const setOpen = useGitMapStore((s) => s.setShortcutsOpen);
  return (
    <IconButton label="Keyboard shortcuts" title="Keyboard shortcuts (?)" onClick={() => setOpen(true)}>
      <Keyboard />
    </IconButton>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="not-first:mt-3 not-first:border-t not-first:border-hairline not-first:pt-3">
      <h3 className="mb-1.5 font-mono text-[9.5px] font-medium tracking-[0.12em] text-ink-muted uppercase">
        {title}
      </h3>
      <ul className="grid grid-cols-2 gap-x-3 gap-y-1.5">{children}</ul>
    </section>
  );
}

function Item({ glyph, label }: { glyph: ReactNode; label: string }) {
  return (
    <li className="flex items-center gap-2 text-[11px] text-ink-secondary">
      <svg aria-hidden width="28" height="14" viewBox="0 0 28 14" className="shrink-0 overflow-visible">
        {glyph}
      </svg>
      {label}
    </li>
  );
}

const BG = "var(--bg-elevated)";

function Track({ color }: { color: string }) {
  return <line x1="0" y1="7" x2="28" y2="7" stroke={color} strokeWidth="2.5" strokeLinecap="round" />;
}

function Corridor({ color, ghost }: { color: string; ghost?: boolean }) {
  return (
    <>
      <rect
        x="0.5"
        y="1.5"
        width="27"
        height="11"
        rx="2"
        fill={ghost ? "url(#gm-legend-hatch)" : `color-mix(in oklab, ${color} 10%, transparent)`}
        stroke={ghost ? color : "var(--border-strong)"}
        strokeDasharray={ghost ? "2.5 2" : undefined}
        strokeOpacity={ghost ? 0.6 : 1}
      />
      <rect x="0.5" y="1.5" width="2.5" height="11" fill={color} opacity={ghost ? 0.6 : 1} />
      <line x1="6" y1="7" x2="25" y2="7" stroke={color} strokeWidth="1.75" opacity={ghost ? 0.6 : 0.9} />
    </>
  );
}

/** The map's visual vocabulary, drawn with the same signals the canvas uses. */
export function Legend() {
  const merged = "var(--signal-merged)";
  return (
    <div>
      <Section title="Stations">
        <Item
          label="Commit"
          glyph={
            <>
              <Track color="var(--signal-trunk)" />
              <circle cx="14" cy="7" r="4.5" fill={BG} stroke="var(--signal-trunk)" strokeWidth="1.75" />
            </>
          }
        />
        <Item
          label="Merge"
          glyph={
            <>
              <Track color={merged} />
              <circle cx="14" cy="7" r="5" fill={BG} stroke={merged} strokeWidth="1.5" />
              <circle cx="14" cy="7" r="2.2" fill="none" stroke={merged} strokeWidth="1.25" />
            </>
          }
        />
        <Item
          label="Squash / rebased"
          glyph={
            <>
              <Track color="var(--signal-active)" />
              <path d="M14 1.5 L19.5 7 L14 12.5 L8.5 7 Z" fill={BG} stroke="var(--signal-squash)" strokeWidth="1.5" />
            </>
          }
        />
        <Item
          label="Selected"
          glyph={
            <>
              <circle cx="14" cy="7" r="7.5" fill="none" stroke="var(--accent)" strokeOpacity="0.35" />
              <circle cx="14" cy="7" r="4.5" fill="var(--accent)" stroke={BG} strokeWidth="1.5" />
            </>
          }
        />
      </Section>

      <Section title="Corridors">
        <Item label="Trunk" glyph={<Corridor color="var(--signal-trunk)" />} />
        <Item label="Active" glyph={<Corridor color="var(--signal-active)" />} />
        <Item label="Merged" glyph={<Corridor color={merged} />} />
        <Item label="Deleted" glyph={<Corridor color={merged} ghost />} />
        <Item label="Pulled" glyph={<Corridor color="var(--signal-pulled)" />} />
        <Item label="Stale" glyph={<Corridor color="var(--signal-stale)" />} />
      </Section>

      <Section title="Connectors">
        <Item
          label="Merge"
          glyph={
            <>
              <path d="M1 12 C 12 12, 15 8, 22 4" fill="none" stroke={merged} strokeWidth="1.75" strokeLinecap="round" />
              <path d="M27 1.5 L20.4 2.2 L23.4 6.6 Z" fill={merged} />
            </>
          }
        />
        <Item
          label="Merge down"
          glyph={
            <>
              <path d="M1 2 C 12 2, 15 6, 22 10" fill="none" stroke="var(--signal-trunk)" strokeWidth="1.75" strokeLinecap="round" />
              <path d="M27 12.5 L20.4 11.8 L23.4 7.4 Z" fill="var(--signal-trunk)" />
            </>
          }
        />
        <Item
          label="Pull"
          glyph={
            <path d="M1 2 C 12 2, 16 12, 27 12" fill="none" stroke="var(--signal-pulled)" strokeWidth="1.75" strokeDasharray="4 3" />
          }
        />
        <Item
          label="Squash"
          glyph={
            <path
              d="M1 12 C 12 12, 16 2, 27 2"
              fill="none"
              stroke="var(--signal-squash)"
              strokeWidth="1.75"
              strokeDasharray="0.5 3.5"
              strokeLinecap="round"
            />
          }
        />
        <Item
          label="Fork"
          glyph={
            <>
              <path d="M3 2 C 14 2, 14 12, 27 12" fill="none" stroke={merged} strokeWidth="1.75" strokeOpacity="0.75" />
              <circle cx="3" cy="2" r="2.5" fill={BG} stroke={merged} strokeWidth="1.25" />
            </>
          }
        />
      </Section>

      <svg width="0" height="0" className="absolute" aria-hidden>
        <defs>
          <pattern id="gm-legend-hatch" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
            <line x1="0" y1="0" x2="0" y2="4" stroke={merged} strokeOpacity="0.35" strokeWidth="1" />
          </pattern>
        </defs>
      </svg>
    </div>
  );
}

/** A zoom percentage for display: whole numbers, with decimals only when zoomed far out. */
export function formatZoom(pct: number): string {
  if (pct >= 10) return String(Math.round(pct));
  if (pct >= 1) return pct.toFixed(1).replace(/\.0$/, "");
  return pct.toPrecision(1);
}
