/** Joins truthy class names. */
export function cx(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(" ");
}

/** The one focus treatment every interactive primitive shares: a crisp 1px accent ring. */
export const FOCUS_RING =
  "outline-none focus-visible:ring-1 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:ring-offset-canvas";

/** Text and date inputs: a recessed canvas well with a hairline that turns accent on focus. */
export const FIELD = cx(
  "h-7 rounded-[5px] border border-hairline-strong bg-canvas px-2 text-[11px] text-ink transition-colors",
  "placeholder:text-ink-muted outline-none focus-visible:border-accent",
);

/**
 * Text buttons. `primary` inverts ink and paper rather than using the accent, which stays
 * reserved for selection and focus.
 */
export const BUTTON = {
  base: cx(
    "inline-flex h-7 items-center justify-center gap-1.5 rounded-[5px] border px-2.5 text-[11px] font-medium transition-colors",
    "disabled:pointer-events-none disabled:opacity-40",
    FOCUS_RING,
  ),
  primary: "border-transparent bg-ink text-canvas hover:bg-ink/85",
  secondary: "border-hairline-strong bg-surface text-ink hover:bg-hover",
  ghost: "border-transparent text-ink-secondary hover:bg-hover hover:text-ink",
} as const;

export function buttonClass(variant: "primary" | "secondary" | "ghost" = "secondary"): string {
  return cx(BUTTON.base, BUTTON[variant]);
}
