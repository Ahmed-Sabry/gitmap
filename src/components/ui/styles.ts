/** Joins truthy class names. */
export function cx(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(" ");
}

/** The one focus treatment every interactive primitive shares: a crisp 1px accent ring. */
export const FOCUS_RING =
  "outline-none focus-visible:ring-1 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:ring-offset-canvas";
