import { describe, expect, it } from "vitest";
import tokensCss from "../tokens.css?raw";
import type { BranchStatus } from "../../types/gitmap";
import {
  getCanvasTheme,
  parseHex,
  SIGNAL_KINDS,
  signalForStatus,
  THEME_TOKENS,
  TOKEN_NAMES,
  withAlpha,
  type ThemeMode,
} from "../canvasTheme";

/** Custom properties declared in the rule whose selector list contains `selector`. */
function cssBlock(selector: string): Record<string, string> {
  const ruleRe = /([^{}]+)\{([^}]*)\}/g;
  const withoutComments = tokensCss.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [, selectors, body] of withoutComments.matchAll(ruleRe)) {
    if (!selectors.split(",").some((s) => s.trim() === selector)) continue;
    const vars: Record<string, string> = {};
    for (const [, name, value] of body.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) {
      vars[name] = value.trim();
    }
    return vars;
  }
  throw new Error(`No rule for ${selector} in tokens.css`);
}

function luminance(hex: string): number {
  const { r, g, b } = parseHex(hex);
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const MODES: ThemeMode[] = ["dark", "light"];

describe("theme tokens", () => {
  for (const mode of MODES) {
    describe(mode, () => {
      const css = cssBlock(`[data-theme="${mode}"]`);

      it("declares exactly the token contract in tokens.css", () => {
        expect(Object.keys(css).sort()).toEqual([...TOKEN_NAMES].sort());
      });

      it("matches canvasTheme.ts value-for-value", () => {
        for (const name of TOKEN_NAMES) {
          expect(THEME_TOKENS[mode][name].toLowerCase(), name).toBe(css[name].toLowerCase());
        }
      });

      it("uses hex literals only", () => {
        for (const name of TOKEN_NAMES) {
          expect(THEME_TOKENS[mode][name], name).toMatch(/^#[0-9a-f]{6}([0-9a-f]{2})?$/i);
        }
      });

      it("keeps text and signals legible on the canvas", () => {
        const t = THEME_TOKENS[mode];
        const bg = t["bg-canvas"];
        expect(contrast(t["ink-primary"], bg)).toBeGreaterThanOrEqual(7);
        expect(contrast(t["ink-secondary"], bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(t["ink-muted"], bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(t.accent, bg)).toBeGreaterThanOrEqual(3);
        for (const kind of SIGNAL_KINDS) {
          expect(contrast(t[`signal-${kind}`], bg), kind).toBeGreaterThanOrEqual(3);
        }
      });
    });
  }

  it("makes the unattributed :root default the dark theme", () => {
    expect(cssBlock(":root")).toEqual(cssBlock('[data-theme="dark"]'));
  });
});

describe("getCanvasTheme", () => {
  it("resolves every field for both modes with identical shape", () => {
    const dark = getCanvasTheme("dark");
    const light = getCanvasTheme("light");
    expect(Object.keys(dark).sort()).toEqual(Object.keys(light).sort());
    expect(Object.keys(dark.signals).sort()).toEqual([...SIGNAL_KINDS].sort());
    for (const theme of [dark, light]) {
      for (const value of [
        theme.background,
        theme.ink,
        theme.accent,
        theme.grid.dot,
        ...Object.values(theme.signals),
      ]) {
        expect(value).toBeTruthy();
      }
    }
    expect(dark.background).toBe(THEME_TOKENS.dark["bg-canvas"]);
    expect(light.signals.squash).toBe(THEME_TOKENS.light["signal-squash"]);
  });

  it("returns a stable frozen object", () => {
    expect(getCanvasTheme("dark")).toBe(getCanvasTheme("dark"));
    expect(Object.isFrozen(getCanvasTheme("light").signals)).toBe(true);
  });

  it("maps every branch status to a signal", () => {
    const statuses: BranchStatus[] = [
      "Trunk",
      "Active",
      "Merged",
      "MergedAndDeleted",
      "Pulled",
      "Stale",
    ];
    for (const s of statuses) expect(SIGNAL_KINDS).toContain(signalForStatus(s));
    expect(signalForStatus("MergedAndDeleted")).toBe("merged");
  });
});

describe("withAlpha", () => {
  it("converts hex and multiplies existing alpha", () => {
    expect(withAlpha("#ff0000", 0.5)).toBe("rgba(255, 0, 0, 0.5)");
    expect(withAlpha("#00ff0080", 0.5)).toBe("rgba(0, 255, 0, 0.251)");
    expect(withAlpha("#abc", 1)).toBe("rgba(170, 187, 204, 1)");
  });

  it("rejects non-hex input", () => {
    expect(() => withAlpha("red", 1)).toThrow();
  });
});
