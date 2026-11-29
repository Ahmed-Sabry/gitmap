import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cx, FOCUS_RING } from "./ui/styles";

export interface MenuItem {
  label: string;
  hint?: string;
  onSelect: () => void;
}

/**
 * The map's right-click (or Shift+F10 / context-menu key) menu: a WAI-ARIA menu with arrow-key
 * navigation, Enter to choose, Escape or a click elsewhere to close. Focus returns to the map.
 */
export function MapContextMenu({
  label,
  items,
  x,
  y,
  boundsWidth,
  boundsHeight,
  onClose,
}: {
  label: string;
  items: MenuItem[];
  x: number;
  y: number;
  boundsWidth: number;
  boundsHeight: number;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState({ left: x, top: y });

  // Keep the menu inside the map once its size is known.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    setPos({
      left: x + w > boundsWidth - 4 ? Math.max(4, x - w) : x,
      top: y + h > boundsHeight - 4 ? Math.max(4, y - h) : y,
    });
  }, [x, y, boundsWidth, boundsHeight]);

  useEffect(() => {
    ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]')[active]?.focus();
  }, [active]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [onClose]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") setActive((i) => (i + 1) % items.length);
    else if (e.key === "ArrowUp") setActive((i) => (i - 1 + items.length) % items.length);
    else if (e.key === "Home") setActive(0);
    else if (e.key === "End") setActive(items.length - 1);
    else if (e.key === "Escape" || e.key === "Tab") onClose();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
      className="absolute z-20 min-w-48 rounded-[6px] border border-hairline-strong bg-elevated p-1 shadow-[0_12px_32px_-12px_rgb(0_0_0/0.5)]"
      style={pos}
    >
      {items.map((item, i) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          tabIndex={i === active ? 0 : -1}
          onPointerEnter={() => setActive(i)}
          onClick={() => {
            onClose();
            item.onSelect();
          }}
          className={cx(
            "flex w-full items-center justify-between gap-4 rounded-[4px] px-2 py-1.5 text-left text-[12px] text-ink hover:bg-hover focus:bg-hover",
            FOCUS_RING,
          )}
        >
          {item.label}
          {item.hint && <span className="font-mono text-[10px] text-ink-muted">{item.hint}</span>}
        </button>
      ))}
    </div>
  );
}
