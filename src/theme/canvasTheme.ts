import type { BranchStatus } from "../types/gitmap";

/**
 * Typed mirror of `tokens.css` for the Canvas 2D renderer, which paints with literal colour
 * strings rather than CSS variables. The parity test parses `tokens.css` and checks that every
 * token here matches it exactly, so edit both together.
 */

export type ThemeMode = "dark" | "light";

export const TOKEN_NAMES = [
  "bg-canvas",
  "bg-surface",
  "bg-elevated",
  "bg-hover",
  "border-subtle",
  "border-strong",
  "ink-primary",
  "ink-secondary",
  "ink-muted",
  "accent",
  "signal-trunk",
  "signal-merged",
  "signal-active",
  "signal-pulled",
  "signal-squash",
  "signal-stale",
  "diff-add-bg",
  "diff-add-ink",
  "diff-del-bg",
  "diff-del-ink",
] as const;

export type TokenName = (typeof TOKEN_NAMES)[number];
export type TokenSet = Readonly<Record<TokenName, string>>;

export const THEME_TOKENS: Readonly<Record<ThemeMode, TokenSet>> = {
  dark: {
    "bg-canvas": "#100f0d",
    "bg-surface": "#171613",
    "bg-elevated": "#201e1a",
    "bg-hover": "#2a2722",
    "border-subtle": "#ede4d414",
    "border-strong": "#ede4d42b",
    "ink-primary": "#ede6da",
    "ink-secondary": "#b5ab9b",
    "ink-muted": "#857c6f",
    accent: "#ff5b37",
    "signal-trunk": "#93a8c8",
    "signal-merged": "#74c294",
    "signal-active": "#e6b24f",
    "signal-pulled": "#6db8c6",
    "signal-squash": "#b598d8",
    "signal-stale": "#8b8377",
    "diff-add-bg": "#74c2941f",
    "diff-add-ink": "#9fd8b4",
    "diff-del-bg": "#ff6a5a1f",
    "diff-del-ink": "#f4a196",
  },
  light: {
    "bg-canvas": "#f5f1e8",
    "bg-surface": "#faf7f0",
    "bg-elevated": "#ffffff",
    "bg-hover": "#ece6d9",
    "border-subtle": "#2a221717",
    "border-strong": "#2a221730",
    "ink-primary": "#1d1a15",
    "ink-secondary": "#4f4840",
    "ink-muted": "#756c60",
    accent: "#d13e1a",
    "signal-trunk": "#3e5c87",
    "signal-merged": "#2e7a4e",
    "signal-active": "#9c6609",
    "signal-pulled": "#23707f",
    "signal-squash": "#6c4a99",
    "signal-stale": "#81796d",
    "diff-add-bg": "#2e7a4e1a",
    "diff-add-ink": "#1f5c39",
    "diff-del-bg": "#d13e1a1a",
    "diff-del-ink": "#9c2f14",
  },
};

export type SignalKind = "trunk" | "merged" | "active" | "pulled" | "squash" | "stale";

export const SIGNAL_KINDS: readonly SignalKind[] = [
  "trunk",
  "merged",
  "active",
  "pulled",
  "squash",
  "stale",
];

export interface CanvasTheme {
  readonly mode: ThemeMode;
  readonly background: string;
  readonly surface: string;
  readonly elevated: string;
  readonly hairline: string;
  readonly hairlineStrong: string;
  readonly ink: string;
  readonly inkSecondary: string;
  readonly inkMuted: string;
  readonly accent: string;
  readonly signals: Readonly<Record<SignalKind, string>>;
  /** Drafting-grid marks, derived from the primary ink so they track the theme. */
  readonly grid: { readonly dot: string; readonly major: string };
  readonly fonts: { readonly sans: string; readonly mono: string };
}

export const FONT_SANS = '"IBM Plex Sans", ui-sans-serif, system-ui, -apple-system, sans-serif';
export const FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

/** `#rgb`, `#rrggbb` or `#rrggbbaa` → `rgba(r, g, b, a)`, multiplying any existing alpha. */
export function withAlpha(hex: string, alpha: number): string {
  const { r, g, b, a } = parseHex(hex);
  const out = Math.round(Math.min(1, Math.max(0, a * alpha)) * 1000) / 1000;
  return `rgba(${r}, ${g}, ${b}, ${out})`;
}

export function parseHex(hex: string): { r: number; g: number; b: number; a: number } {
  let h = hex.trim().replace(/^#/, "");
  if (h.length === 3 || h.length === 4) {
    h = [...h].map((c) => c + c).join("");
  }
  if (!/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(h)) {
    throw new Error(`Not a hex colour: ${hex}`);
  }
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
    a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
  };
}

function buildCanvasTheme(mode: ThemeMode): CanvasTheme {
  const t = THEME_TOKENS[mode];
  return Object.freeze({
    mode,
    background: t["bg-canvas"],
    surface: t["bg-surface"],
    elevated: t["bg-elevated"],
    hairline: t["border-subtle"],
    hairlineStrong: t["border-strong"],
    ink: t["ink-primary"],
    inkSecondary: t["ink-secondary"],
    inkMuted: t["ink-muted"],
    accent: t.accent,
    signals: Object.freeze({
      trunk: t["signal-trunk"],
      merged: t["signal-merged"],
      active: t["signal-active"],
      pulled: t["signal-pulled"],
      squash: t["signal-squash"],
      stale: t["signal-stale"],
    }),
    grid: Object.freeze({
      dot: withAlpha(t["ink-primary"], mode === "dark" ? 0.07 : 0.09),
      major: withAlpha(t["ink-primary"], mode === "dark" ? 0.12 : 0.15),
    }),
    fonts: Object.freeze({ sans: FONT_SANS, mono: FONT_MONO }),
  });
}

const CACHE: Record<ThemeMode, CanvasTheme> = {
  dark: buildCanvasTheme("dark"),
  light: buildCanvasTheme("light"),
};

/** Resolved, frozen palette for a theme. Cheap to call every frame. */
export function getCanvasTheme(mode: ThemeMode): CanvasTheme {
  return CACHE[mode];
}

/** The signal a branch lane is drawn in. Merged ghosts share the merged signal. */
export function signalForStatus(status: BranchStatus): SignalKind {
  switch (status) {
    case "Trunk":
      return "trunk";
    case "Active":
      return "active";
    case "Merged":
    case "MergedAndDeleted":
      return "merged";
    case "Pulled":
      return "pulled";
    case "Stale":
      return "stale";
  }
}
