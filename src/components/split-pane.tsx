import {
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";

function loadPct(key: string, fallback: number): number {
  try {
    const raw = localStorage.getItem(key);
    if (raw != null) {
      const n = Number(raw);
      if (Number.isFinite(n) && n > 5 && n < 95) return n;
    }
  } catch {
    /* ignore */
  }
  return fallback;
}

/**
 * A minimal, dependency-free split pane used to resize application frames
 * both horizontally and vertically. The divider position (share of the first
 * pane, in %) is persisted to localStorage under `storageKey`.
 */
export function SplitPane({
  direction,
  storageKey,
  defaultPct,
  minPct = 12,
  maxPct = 85,
  minSecondPct = 20,
  className,
  children,
}: {
  direction: "horizontal" | "vertical";
  storageKey: string;
  /** Initial share (in %) of the first pane when nothing is stored yet. */
  defaultPct: number;
  minPct?: number;
  maxPct?: number;
  /** Keeps the second pane usable: the first pane can never exceed this. */
  minSecondPct?: number;
  className?: string;
  children: [ReactNode, ReactNode];
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const [pct, setPct] = useState(() => loadPct(storageKey, defaultPct));

  // Persist on every committed change (also fires once on mount).
  const commitPct = (next: number) => {
    setPct(next);
    try {
      localStorage.setItem(storageKey, String(Math.round(next)));
    } catch {
      /* ignore */
    }
  };

  const isHorizontal = direction === "horizontal";

  const applyMove = (client: number) => {
    if (!draggingRef.current) return;
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const span = isHorizontal ? rect.width : rect.height;
    if (span <= 0) return;
    const offset = isHorizontal ? client - rect.left : client - rect.top;
    const raw = (offset / span) * 100;
    const lo = Math.max(1, minPct);
    const hi = Math.min(99, maxPct, 100 - Math.max(1, minSecondPct));
    commitPct(Math.round(Math.min(hi, Math.max(lo, raw)) * 10) / 10);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    draggingRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  const stopDragging = (e: PointerEvent<HTMLDivElement>) => {
    draggingRef.current = false;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId))
        e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  return (
    <div
      ref={containerRef}
      className={cn(
        "flex min-h-0 min-w-0 overflow-hidden",
        isHorizontal ? "flex-row" : "flex-col",
        className,
      )}
    >
      <div
        className={cn(
          "min-h-0 min-w-0 overflow-hidden",
          isHorizontal ? "h-full" : "w-full",
        )}
        style={
          isHorizontal ? { width: `${pct}%` } : { height: `${pct}%` }
        }
      >
        {children[0]}
      </div>
      <div
        role="separator"
        aria-orientation={isHorizontal ? "vertical" : "horizontal"}
        aria-label="Resize"
        onPointerDown={onPointerDown}
        onPointerMove={(e) =>
          applyMove(isHorizontal ? e.clientX : e.clientY)
        }
        onPointerUp={stopDragging}
        onPointerCancel={stopDragging}
        className={cn(
          "z-10 shrink-0 touch-none select-none bg-zinc-800 transition-colors hover:bg-zinc-600",
          isHorizontal
            ? "w-1 cursor-col-resize"
            : "h-1 cursor-row-resize",
        )}
      />
      <div
        className={cn(
          "flex min-h-0 min-w-0 flex-1 overflow-hidden",
          isHorizontal ? "h-full" : "w-full",
        )}
      >
        {children[1]}
      </div>
    </div>
  );
}
