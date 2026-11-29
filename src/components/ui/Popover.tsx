import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cx } from "./styles";

export interface PopoverTriggerProps {
  onClick: () => void;
  "aria-expanded": boolean;
  "aria-haspopup": "dialog";
  "aria-controls": string;
}

export interface PopoverProps {
  /** Render the anchor; spread `props` onto the button that opens the popover. */
  trigger: (props: PopoverTriggerProps, open: boolean) => ReactNode;
  /** Panel content; the function form receives `close` for "Apply"-style actions. */
  children: ReactNode | ((close: () => void) => ReactNode);
  /** Controlled open state. Omit for uncontrolled use. */
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Horizontal alignment of the panel against the anchor. */
  align?: "start" | "center" | "end";
  side?: "bottom" | "top";
  /** Accessible name for the panel. */
  label?: string;
  className?: string;
  panelClassName?: string;
}

const ALIGN = {
  start: "left-0",
  center: "left-1/2 -translate-x-1/2",
  end: "right-0",
} as const;

/**
 * Anchored popover panel. Dismisses on Escape (returning focus to the trigger, and keeping the
 * key from also reaching global shortcuts such as canvas deselect) and on any pointer-down
 * outside the anchor + panel.
 */
export function Popover({
  trigger,
  children,
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  align = "start",
  side = "bottom",
  label,
  className,
  panelClassName,
}: PopoverProps) {
  const [openState, setOpenState] = useState(defaultOpen);
  const controlled = openProp !== undefined;
  const open = controlled ? openProp : openState;

  const rootRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  const setOpen = useCallback(
    (next: boolean) => {
      if (!controlled) setOpenState(next);
      onOpenChange?.(next);
    },
    [controlled, onOpenChange],
  );
  const close = useCallback(() => setOpen(false), [setOpen]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Capture phase on window: stop the event before target/bubble listeners see it.
      e.stopPropagation();
      setOpen(false);
      rootRef.current
        ?.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(panelId)}"]`)
        ?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
    };
  }, [open, setOpen, panelId]);

  const triggerProps: PopoverTriggerProps = {
    onClick: () => setOpen(!open),
    "aria-expanded": open,
    "aria-haspopup": "dialog",
    "aria-controls": panelId,
  };

  return (
    <div ref={rootRef} className={cx("relative inline-flex", className)}>
      {trigger(triggerProps, open)}
      {open && (
        <div
          id={panelId}
          role="dialog"
          aria-label={label}
          className={cx(
            "absolute z-40 min-w-48 rounded-[6px] border border-hairline-strong bg-elevated p-2 text-ink",
            "shadow-[0_12px_32px_-12px_rgb(0_0_0/0.45)]",
            side === "bottom" ? "top-full mt-1.5" : "bottom-full mb-1.5",
            ALIGN[align],
            panelClassName,
          )}
        >
          {typeof children === "function" ? children(close) : children}
        </div>
      )}
    </div>
  );
}
