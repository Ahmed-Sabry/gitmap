import type { ComponentPropsWithRef, ReactNode } from "react";
import { cx, FOCUS_RING } from "./styles";

export interface IconButtonProps extends Omit<ComponentPropsWithRef<"button">, "children"> {
  /** Accessible name, also shown as the native tooltip unless `title` overrides it. */
  label: string;
  /** Toggle state. When set (true or false) the button exposes `aria-pressed`. */
  active?: boolean;
  /** `sm` is 24px for dense rows; the default `md` is the 28px instrument size. */
  size?: "sm" | "md";
  children: ReactNode;
}

/** Uniform square instrument button for a single icon. */
export function IconButton({
  label,
  active,
  size = "md",
  title,
  className,
  type = "button",
  children,
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      aria-pressed={active}
      title={title ?? label}
      className={cx(
        "inline-flex shrink-0 items-center justify-center rounded-[5px] border transition-colors",
        "disabled:pointer-events-none disabled:opacity-40",
        "[&_svg]:h-3.5 [&_svg]:w-3.5",
        size === "md" ? "h-7 w-7" : "h-6 w-6",
        active
          ? "border-hairline-strong bg-elevated text-ink"
          : "border-transparent text-ink-secondary hover:bg-hover hover:text-ink",
        FOCUS_RING,
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}
