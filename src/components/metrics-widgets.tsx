import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import { createPortal } from "react-dom";
import { Check, Crosshair, Globe2, GripVertical, Pencil, X } from "lucide-react";
import {
  Bar,
  BarChart,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip as RTooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../api/router";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  formatBytes,
  formatMs,
  statusClassName,
  statusDotColor,
} from "@/lib/format";

export type OverviewData = inferRouterOutputs<AppRouter>["metrics"]["overview"];

const WidgetHeaderTargetContext = createContext<HTMLElement | null>(null);

const CLASS_COLORS: Record<string, string> = {
  "2xx": "#34d399",
  "3xx": "#38bdf8",
  "4xx": "#fbbf24",
  "5xx": "#f87171",
  "Network error": "#71717a",
};

const TOOLTIP_STYLE = {
  background: "#131429",
  border: "1px solid #2e315e",
  borderRadius: 8,
  fontSize: 12,
};

/** Time axis tick with both the calendar day and time for unambiguous points. */
function timeTick() {
  return (t: Date | number) => {
    const d = new Date(t);
    return d.toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };
}

type ChartPointerState = {
  activeLabel?: string | number | Date;
  activePayload?: Array<{ payload?: { t?: string | number | Date } }>;
};

type TimePoint = { t: number };
type TimeRange = { start: number; end: number };
type ZoomSelection = { left: number; width: number };

export function useTimeViewport<T extends TimePoint>(data: T[]) {
  const [range, setRange] = useState<TimeRange>(() => ({
    start: 0,
    end: Math.max(0, data.length - 1),
  }));
  const [dragSelection, setDragSelection] = useState<{
    startX: number;
    currentX: number;
  } | null>(null);
  const dragSelectionRef = useRef<typeof dragSelection>(null);
  const suppressClickRef = useRef(false);
  const maxIndex = Math.max(0, data.length - 1);
  const previousMaxIndex = useRef(maxIndex);
  const start = Math.min(range.start, maxIndex);
  const end = Math.min(Math.max(range.end, start), maxIndex);
  const visible = data.slice(start, end + 1);

  useEffect(() => {
    const wasEmpty = previousMaxIndex.current === 0 && maxIndex > 0;
    previousMaxIndex.current = maxIndex;
    setRange((current) =>
      wasEmpty
        ? { start: 0, end: maxIndex }
        : {
            start: Math.min(current.start, maxIndex),
            end: Math.min(Math.max(current.end, current.start), maxIndex),
          },
    );
  }, [maxIndex]);

  const setCenteredSpan = (span: number) => {
    const nextSpan = Math.max(2, Math.min(maxIndex, Math.round(span)));
    const center = (start + end) / 2;
    const nextStart = Math.max(0, Math.min(maxIndex - nextSpan, Math.round(center - nextSpan / 2)));
    setRange({ start: nextStart, end: Math.min(maxIndex, nextStart + nextSpan) });
  };

  const zoom = (factor: number) => setCenteredSpan((end - start) * factor);
  const pan = (direction: number) => {
    const span = end - start;
    const step = Math.max(1, Math.round(Math.max(span, 1) * 0.2)) * direction;
    const nextStart = Math.max(0, Math.min(maxIndex - span, start + step));
    setRange({ start: nextStart, end: Math.min(maxIndex, nextStart + span) });
  };

  const onWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    if (maxIndex < 2) return;
    if (!event.shiftKey && event.deltaX === 0) return;
    const delta = event.deltaX || event.deltaY;
    if (delta === 0) return;
    event.preventDefault();
    pan(Math.sign(delta));
  };

  const getPointerX = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || maxIndex - start < 1) return;
    const startX = getPointerX(event);
    const next = { startX, currentX: startX };
    dragSelectionRef.current = next;
    setDragSelection(next);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragSelectionRef.current) return;
    const next = {
      ...dragSelectionRef.current,
      currentX: getPointerX(event),
    };
    dragSelectionRef.current = next;
    setDragSelection(next);
  };

  const finishPointerSelection = (event: ReactPointerEvent<HTMLDivElement>) => {
    const selection = dragSelectionRef.current;
    if (!selection) return;
    dragSelectionRef.current = null;
    setDragSelection(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    const left = Math.min(selection.startX, getPointerX(event));
    const right = Math.max(selection.startX, getPointerX(event));
    const span = end - start;
    const nextStart = start + Math.round(left * span);
    const nextEnd = start + Math.round(right * span);
    if (nextEnd - nextStart >= 1) {
      suppressClickRef.current = true;
      setRange({ start: nextStart, end: Math.min(end, nextEnd) });
    }
  };

  const onClickCapture = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!suppressClickRef.current) return;
    suppressClickRef.current = false;
    event.stopPropagation();
  };

  const selection: ZoomSelection | null = dragSelection
    ? {
        left: Math.min(dragSelection.startX, dragSelection.currentX) * 100,
        width: Math.abs(dragSelection.currentX - dragSelection.startX) * 100,
      }
    : null;

  const controls = (
    <div className="flex items-center gap-1 text-[10px] text-zinc-500">
      <span className="mr-1 hidden sm:inline">Shift+scroll</span>
      <button
        type="button"
        aria-label="Scroll chart left"
        title="Scroll chart left"
        onClick={() => pan(-1)}
        disabled={start === 0}
        className="grid h-6 w-6 place-items-center rounded border border-zinc-700 bg-zinc-950/40 text-zinc-300 hover:border-zinc-500 disabled:cursor-not-allowed disabled:opacity-40"
      >
        ←
      </button>
      <button
        type="button"
        aria-label="Scroll chart right"
        title="Scroll chart right"
        onClick={() => pan(1)}
        disabled={end === maxIndex}
        className="grid h-6 w-6 place-items-center rounded border border-zinc-700 bg-zinc-950/40 text-zinc-300 hover:border-zinc-500 disabled:cursor-not-allowed disabled:opacity-40"
      >
        →
      </button>
      <button
        type="button"
        aria-label="Zoom out"
        title="Zoom out"
        onClick={() => zoom(1.5)}
        disabled={start === 0 && end === maxIndex}
        className="grid h-6 w-6 place-items-center rounded border border-zinc-700 bg-zinc-950/40 text-sm leading-none text-zinc-300 hover:border-zinc-500 disabled:cursor-not-allowed disabled:opacity-40"
      >
        −
      </button>
      <button
        type="button"
        aria-label="Zoom in"
        title="Zoom in"
        onClick={() => zoom(0.7)}
        disabled={end - start <= 2}
        className="grid h-6 w-6 place-items-center rounded border border-zinc-700 bg-zinc-950/40 text-sm leading-none text-zinc-300 hover:border-zinc-500 disabled:cursor-not-allowed disabled:opacity-40"
      >
        +
      </button>
      <button
        type="button"
        onClick={() => setRange({ start: 0, end: maxIndex })}
        disabled={start === 0 && end === maxIndex}
        className="h-6 rounded border border-zinc-700 bg-zinc-950/40 px-1.5 text-zinc-400 hover:border-zinc-500 hover:text-zinc-200 disabled:cursor-not-allowed disabled:opacity-40"
      >
        Reset
      </button>
    </div>
  );

  return {
    visible,
    bounds: visible.length ? { start: visible[0].t, end: visible[visible.length - 1].t } : undefined,
    controls,
    onWheel,
    zoomHandlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: finishPointerSelection,
      onPointerCancel: finishPointerSelection,
      onClickCapture,
    },
    selection,
  };
}

export function ChartZoomSelection({ selection }: { selection: ZoomSelection | null }) {
  if (!selection || selection.width === 0) return null;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-y-0 z-20 rounded border border-violet-300/80 bg-violet-400/15"
      style={{ left: `${selection.left}%`, width: `${selection.width}%` }}
    />
  );
}

export type TimeAsymptoteMarker = {
  id: string;
  timestamp: number;
  name: string;
};

export type TimeAsymptoteState = {
  markers: TimeAsymptoteMarker[];
  placing: boolean;
  onChartClick: (state: unknown) => void;
  begin: () => void;
  cancel: () => void;
  add: (timestamp: number) => void;
  rename: (id: string, name: string) => void;
  remove: (id: string) => void;
  clear: () => void;
};

function markerId(prefix: string, timestamp: number, position: number) {
  return `${prefix}-${timestamp}-${position}`;
}

export function useTimeAsymptote(
  resetKey?: string | number | null,
  prefix = "A",
  initialMarkers?: () => TimeAsymptoteMarker[],
): TimeAsymptoteState {
  const [markers, setMarkers] = useState<TimeAsymptoteMarker[]>(
    () => initialMarkers?.() ?? [],
  );
  const [placing, setPlacing] = useState(false);

  useEffect(() => {
    if (resetKey === undefined) return;
    setMarkers([]);
    setPlacing(false);
  }, [resetKey]);

  const add = (timestamp: number) => {
    if (!Number.isFinite(timestamp)) return;
    setMarkers((current) =>
      current.some((marker) => marker.timestamp === timestamp)
        ? current
        : [
            ...current,
            {
              id: markerId(prefix, timestamp, current.length + 1),
              timestamp,
              name: `${prefix}${current.length + 1}`,
            },
          ],
    );
    setPlacing(false);
  };

  const onChartClick = (state: unknown) => {
    if (!placing || !state) return;
    const point = state as ChartPointerState;
    const raw = point.activePayload?.[0]?.payload?.t ?? point.activeLabel;
    const next = raw instanceof Date ? raw.getTime() : Number(raw);
    if (!Number.isFinite(next)) return;
    add(next);
  };

  return {
    markers,
    placing,
    onChartClick,
    begin: () => setPlacing(true),
    cancel: () => setPlacing(false),
    add,
    rename: (id: string, name: string) => {
      const nextName = name.trim();
      if (!nextName) return;
      setMarkers((current) =>
        current.map((marker) =>
          marker.id === id ? { ...marker, name: nextName.slice(0, 80) } : marker,
        ),
      );
    },
    remove: (id: string) => {
      setMarkers((current) => current.filter((marker) => marker.id !== id));
    },
    clear: () => {
      setMarkers([]);
      setPlacing(false);
    },
  };
}

const GLOBAL_ASYMPTOTES_KEY = "aw.global-asymptotes.v1";
const GlobalAsymptoteContext = createContext<TimeAsymptoteState | null>(null);

function loadGlobalAsymptotes(): TimeAsymptoteMarker[] {
  try {
    const stored = JSON.parse(localStorage.getItem(GLOBAL_ASYMPTOTES_KEY) ?? "[]");
    if (!Array.isArray(stored)) return [];
    return stored.flatMap((value) => {
      if (
        !value ||
        typeof value !== "object" ||
        typeof value.id !== "string" ||
        typeof value.timestamp !== "number" ||
        !Number.isFinite(value.timestamp) ||
        typeof value.name !== "string"
      ) {
        return [];
      }
      return [{ id: value.id, timestamp: value.timestamp, name: value.name }];
    });
  } catch {
    return [];
  }
}

export function GlobalAsymptoteProvider({ children }: { children: ReactNode }) {
  const state = useTimeAsymptote(undefined, "G", loadGlobalAsymptotes);

  useEffect(() => {
    try {
      localStorage.setItem(GLOBAL_ASYMPTOTES_KEY, JSON.stringify(state.markers));
    } catch {
      // Local markers still work if browser storage is unavailable.
    }
  }, [state.markers]);

  return (
    <GlobalAsymptoteContext.Provider value={state}>
      {children}
    </GlobalAsymptoteContext.Provider>
  );
}

export function useGlobalTimeAsymptote() {
  const state = useContext(GlobalAsymptoteContext);
  if (!state) {
    throw new Error("useGlobalTimeAsymptote must be used within GlobalAsymptoteProvider");
  }
  return state;
}

function AsymptoteChip({
  marker,
  state,
  scope,
}: {
  marker: TimeAsymptoteMarker;
  state: TimeAsymptoteState;
  scope: "chart" | "global";
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(marker.name);
  const exactTime = new Date(marker.timestamp).toLocaleString();
  const isGlobal = scope === "global";
  const save = () => {
    state.rename(marker.id, draft);
    setEditing(false);
  };

  useEffect(() => setDraft(marker.name), [marker.name]);

  return (
    <span
      className={`inline-flex h-7 max-w-52 items-center gap-1 rounded-md border px-1.5 tabular-nums outline-none transition-colors ${
        isGlobal
          ? "border-sky-600/50 bg-sky-50 text-sky-800 dark:border-sky-400/40 dark:bg-sky-400/10 dark:text-sky-200"
          : "border-amber-600/50 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200"
      }`}
      title={`${isGlobal ? "Global" : "Chart"} asymptote · ${exactTime}`}
    >
      {isGlobal && <Globe2 className="h-3 w-3 shrink-0" aria-hidden="true" />}
      {editing ? (
        <input
          aria-label="Asymptote name"
          autoFocus
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={save}
          onKeyDown={(event) => {
            if (event.key === "Enter") save();
            if (event.key === "Escape") {
              setDraft(marker.name);
              setEditing(false);
            }
          }}
          className="min-w-0 w-16 bg-transparent text-[10px] font-semibold outline-none"
        />
      ) : (
        <span className="max-w-20 truncate font-semibold">{marker.name}</span>
      )}
      <span className="truncate text-[10px] opacity-80">{exactTime}</span>
      <button
        type="button"
        aria-label={`Rename ${marker.name}`}
        title={`Rename ${marker.name}`}
        onClick={() => setEditing(true)}
        className="grid h-5 w-5 shrink-0 place-items-center rounded outline-none hover:bg-black/10 focus-visible:ring-2 focus-visible:ring-current dark:hover:bg-white/10"
      >
        {editing ? <Check className="h-3 w-3" /> : <Pencil className="h-3 w-3" />}
      </button>
      <button
        type="button"
        aria-label={`Remove ${marker.name}`}
        title={`Remove ${marker.name}`}
        onClick={() => state.remove(marker.id)}
        className="grid h-5 w-5 shrink-0 place-items-center rounded outline-none hover:bg-black/10 focus-visible:ring-2 focus-visible:ring-current dark:hover:bg-white/10"
      >
        <X className="h-3 w-3" />
      </button>
    </span>
  );
}

export function AsymptoteControls({
  state,
  globalState,
  availableTimestamps = [],
  extraControls,
}: {
  state: TimeAsymptoteState;
  globalState?: TimeAsymptoteState;
  availableTimestamps?: number[];
  extraControls?: ReactNode;
}) {
  const headerTarget = useContext(WidgetHeaderTargetContext);
  const [selectedTimestamp, setSelectedTimestamp] = useState("");
  const candidates = [...new Set(availableTimestamps)]
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  const selectedCandidate = candidates.includes(Number(selectedTimestamp))
    ? selectedTimestamp
    : candidates[0]?.toString() ?? "";
  const placingState = state.placing ? state : globalState?.placing ? globalState : null;
  const controls = (
    <div
      className={`${headerTarget ? "flex max-w-full flex-wrap items-center justify-end" : "mb-1 flex min-h-7 max-w-full flex-wrap items-center justify-end"} gap-1.5 text-[10px]`}
    >
      {placingState ? (
        <>
          <span className="text-amber-700 dark:text-amber-300">
            Click the chart or choose a time
          </span>
          <select
            aria-label="Asymptote timestamp"
            value={selectedCandidate}
            onChange={(event) => setSelectedTimestamp(event.target.value)}
            className="h-7 max-w-44 rounded-md border border-zinc-700 bg-zinc-950 px-1.5 tabular-nums text-zinc-200 outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
          >
            {candidates.map((timestamp) => (
              <option key={timestamp} value={timestamp}>
                {new Date(timestamp).toLocaleString()}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!selectedCandidate}
            onClick={() => placingState.add(Number(selectedCandidate))}
            className="h-7 rounded-md border border-amber-600/50 bg-amber-50 px-2 font-medium text-amber-800 outline-none transition-colors hover:bg-amber-100 focus-visible:ring-2 focus-visible:ring-amber-500 disabled:cursor-not-allowed disabled:opacity-50 dark:border-amber-500/50 dark:bg-amber-500/10 dark:text-amber-200 dark:hover:bg-amber-500/15"
          >
            Place selected
          </button>
        </>
      ) : (
        <>
          {state.markers.map((marker) => (
            <AsymptoteChip key={marker.id} marker={marker} state={state} scope="chart" />
          ))}
          {globalState?.markers.map((marker) => (
            <AsymptoteChip key={marker.id} marker={marker} state={globalState} scope="global" />
          ))}
        </>
      )}
      <button
        type="button"
        aria-pressed={state.placing}
        title="Add a chart-specific vertical boundary at the nearest recorded time"
        onClick={() => {
          if (state.placing) state.cancel();
          else {
            globalState?.cancel();
            state.begin();
          }
        }}
        className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-amber-400 ${
          state.placing
            ? "border-amber-600/50 bg-amber-50 text-amber-800 dark:border-amber-500/50 dark:bg-amber-500/10 dark:text-amber-300"
            : "border-zinc-700 bg-zinc-950/40 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200"
        }`}
      >
        <Crosshair className="h-3 w-3" />
        {state.placing ? "Cancel" : "Add chart"}
      </button>
      {globalState && (
        <button
          type="button"
          aria-pressed={globalState.placing}
          title="Add a global vertical boundary that appears on every time-based chart"
          onClick={() => {
            if (globalState.placing) globalState.cancel();
            else {
              state.cancel();
              globalState.begin();
            }
          }}
          className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-sky-400 ${
            globalState.placing
              ? "border-sky-600/50 bg-sky-50 text-sky-800 dark:border-sky-400/50 dark:bg-sky-400/10 dark:text-sky-200"
              : "border-zinc-700 bg-zinc-950/40 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200"
          }`}
        >
          <Globe2 className="h-3 w-3" />
          {globalState.placing ? "Cancel global" : "Add global"}
        </button>
      )}
      {state.markers.length > 1 && (
        <button
          type="button"
          aria-label="Remove all chart asymptotes"
          title="Remove all chart asymptotes"
          onClick={state.clear}
          className="h-7 rounded-md px-1.5 text-zinc-500 outline-none transition-colors hover:bg-zinc-800 hover:text-zinc-200 focus-visible:ring-2 focus-visible:ring-amber-400"
        >
          Clear chart
        </button>
      )}
      {globalState && globalState.markers.length > 1 && (
        <button
          type="button"
          aria-label="Remove all global asymptotes"
          title="Remove all global asymptotes"
          onClick={globalState.clear}
          className="h-7 rounded-md px-1.5 text-zinc-500 outline-none transition-colors hover:bg-zinc-800 hover:text-zinc-200 focus-visible:ring-2 focus-visible:ring-sky-400"
        >
          Clear global
        </button>
      )}
      {extraControls}
    </div>
  );

  return headerTarget ? createPortal(controls, headerTarget) : controls;
}

export function renderTimeAsymptoteLines(
  state: TimeAsymptoteState,
  scope: "chart" | "global" = "chart",
  bounds?: { start: number; end: number },
) {
  const isGlobal = scope === "global";
  return state.markers
    .filter((marker) => !bounds || (marker.timestamp >= bounds.start && marker.timestamp <= bounds.end))
    .map((marker) => (
    <ReferenceLine
      key={marker.id}
      x={marker.timestamp}
      ifOverflow="extendDomain"
      stroke={isGlobal ? "var(--global-asymptote-line)" : "var(--asymptote-line)"}
      strokeWidth={2.5}
      label={{
        value: marker.name,
        position: "insideTopRight",
        fill: isGlobal ? "var(--global-asymptote-label)" : "var(--asymptote-label)",
        fontSize: 11,
        fontWeight: 700,
      }}
    />
  ));
}

/**
 * Recharts custom dot: one colored dot per execution, colored by status code
 * (2xx green, 3xx sky, 4xx yellow, 404/5xx red, network error gray).
 */
export function StatusDot(props: {
  cx?: number;
  cy?: number;
  payload?: { statusCode: number | null };
}) {
  const { cx, cy, payload } = props;
  if (cx == null || cy == null) return <g />;
  return (
    <circle
      cx={cx}
      cy={cy}
      r={3}
      fill={statusDotColor(payload?.statusCode ?? null)}
      stroke="none"
    />
  );
}

const DOT_LEGEND: [string, string][] = [
  ["2xx", statusDotColor(200)],
  ["3xx", statusDotColor(302)],
  ["4xx", statusDotColor(400)],
  ["404 / 5xx", statusDotColor(500)],
  ["network", statusDotColor(null)],
];

function StatusDotLegend() {
  return (
    <div className="mb-1 flex flex-wrap items-center gap-3 text-[10px] text-zinc-500">
      {DOT_LEGEND.map(([label, color]) => (
        <span key={label} className="flex items-center gap-1">
          <span
            className="inline-block h-2 w-2 rounded-full"
            style={{ background: color }}
          />
          {label}
        </span>
      ))}
    </div>
  );
}

/**
 * Shell around every widget on the Metrics dashboard: card with a drag
 * handle, a resize grip, and a remove button.
 */
export function WidgetCard({
  title,
  onRemove,
  onMoveStart,
  onResizeStart,
  onResizeConfirm,
  size,
  height,
  isResizing,
  children,
}: {
  title: string;
  onRemove: () => void;
  onMoveStart: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onResizeStart: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onResizeConfirm: () => void;
  size: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;
  height?: number;
  isResizing: boolean;
  children: ReactNode;
}) {
  const [headerTarget, setHeaderTarget] = useState<HTMLElement | null>(null);

  return (
    <WidgetHeaderTargetContext.Provider value={headerTarget}>
      <Card
        className={`group relative h-full overflow-hidden border-zinc-800 bg-zinc-900 py-2 ${isResizing ? "ring-1 ring-violet-400/70 shadow-[0_0_0_4px_rgba(139,92,246,0.12)]" : ""}`}
      >
        <CardHeader className="group flex flex-row items-center gap-1.5 px-3 py-1.5">
          <button
            type="button"
            onPointerDown={onMoveStart}
            aria-label={`Move ${title} widget`}
            title="Drag to move widget"
            className="touch-none cursor-grab rounded text-zinc-600 hover:text-zinc-400 active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
          >
            <GripVertical className="h-4 w-4" />
          </button>
          <CardTitle className="min-w-0 flex-1 text-sm">{title}</CardTitle>
          <div
            ref={setHeaderTarget}
            className="ml-auto flex max-w-[78%] shrink-0 items-center justify-end"
          />
          <button
            type="button"
            aria-label={`Remove ${title} widget`}
            title="Remove widget (re-add it via 'Add widget')"
            className="rounded-sm text-zinc-500 opacity-0 outline-none transition-all hover:text-red-400 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-violet-400"
            onClick={onRemove}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </CardHeader>
        <CardContent className="min-h-0 flex-1 overflow-hidden px-3 pb-1 [&_.h-72]:!h-full">
          {children}
        </CardContent>
        {isResizing && (
          <div className="pointer-events-none absolute right-7 top-1 z-20 rounded border border-violet-400/40 bg-zinc-950/90 px-2 py-1 text-[10px] font-medium text-violet-200 shadow-lg">
            {size} / 12 columns{height ? ` · ${Math.round(height / 20)} rows` : ""}
          </div>
        )}
        <button
          type="button"
          onPointerDown={onResizeStart}
          onPointerUp={onResizeConfirm}
          onPointerCancel={onResizeConfirm}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              onResizeConfirm();
            }
          }}
          aria-label={`Resize ${title} widget`}
          title="Drag to resize widget, then release the mouse button"
          className={`absolute bottom-1 right-1 z-10 h-5 w-5 touch-none cursor-se-resize rounded-sm opacity-0 transition-all group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${isResizing ? "bg-violet-400/20 opacity-100" : "hover:bg-zinc-700/60"}`}
        >
          <span className="pointer-events-none absolute bottom-1 right-1 h-2 w-2 border-b border-r border-zinc-400" />
        </button>
      </Card>
    </WidgetHeaderTargetContext.Provider>
  );
}

export function LatencyWidget({
  data,
  hours: _hours,
}: {
  data: OverviewData;
  hours: number;
}) {
  const asymptote = useTimeAsymptote();
  const globalAsymptote = useGlobalTimeAsymptote();
  const series = data.series.map((point) => ({
    ...point,
    t: new Date(point.t).getTime(),
  }));
  const viewport = useTimeViewport(series);
  return (
    <div className="flex h-72 flex-col">
      <AsymptoteControls
        state={asymptote}
        globalState={globalAsymptote}
        availableTimestamps={series.map((point) => point.t)}
        extraControls={viewport.controls}
      />
      <StatusDotLegend />
      <div
        className={`relative min-h-0 flex-1 ${asymptote.placing ? "cursor-crosshair" : ""}`}
        onWheel={viewport.onWheel}
        {...viewport.zoomHandlers}
      >
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={viewport.visible} onClick={asymptote.onChartClick}>
            <XAxis dataKey="t" type="number" domain={["dataMin", "dataMax"]} tickFormatter={timeTick()} stroke="#52525b" fontSize={11} />
            <YAxis stroke="#52525b" fontSize={11} tickFormatter={(v) => `${v}ms`} />
            <RTooltip contentStyle={TOOLTIP_STYLE} labelFormatter={(t) => new Date(Number(t)).toLocaleString()} />
            {renderTimeAsymptoteLines(asymptote, "chart", viewport.bounds)}
            {renderTimeAsymptoteLines(globalAsymptote, "global", viewport.bounds)}
            <Line type="monotone" dataKey="latencyMs" stroke="#818cf8" strokeWidth={1.5} dot={<StatusDot />} activeDot={<StatusDot />} />
          </LineChart>
        </ResponsiveContainer>
        <ChartZoomSelection selection={viewport.selection} />
      </div>
    </div>
  );
}

export function StatusDistWidget({ data }: { data: OverviewData }) {
  const pieData = [
    { name: "2xx", value: data.statusClasses.s2xx },
    { name: "3xx", value: data.statusClasses.s3xx },
    { name: "4xx", value: data.statusClasses.s4xx },
    { name: "5xx", value: data.statusClasses.s5xx },
    { name: "Network error", value: data.statusClasses.networkError },
  ].filter((d) => d.value > 0);
  return (
    <div className="h-72">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie data={pieData} dataKey="value" nameKey="name" innerRadius={45} outerRadius={75} paddingAngle={2}>
            {pieData.map((entry) => <Cell key={entry.name} fill={CLASS_COLORS[entry.name]} />)}
          </Pie>
          <Legend iconSize={8} wrapperStyle={{ fontSize: 11, color: "#a1a1aa" }} />
          <RTooltip contentStyle={TOOLTIP_STYLE} />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}

export function VolumeWidget({
  data,
  hours: _hours,
}: {
  data: OverviewData;
  hours: number;
}) {
  const asymptote = useTimeAsymptote();
  const globalAsymptote = useGlobalTimeAsymptote();
  const buckets = data.buckets.map((point) => ({
    ...point,
    t: new Date(point.t).getTime(),
  }));
  const viewport = useTimeViewport(buckets);
  return (
    <div className="flex h-72 flex-col">
      <AsymptoteControls
        state={asymptote}
        globalState={globalAsymptote}
        availableTimestamps={buckets.map((point) => point.t)}
        extraControls={viewport.controls}
      />
      <div
        className={`relative min-h-0 flex-1 ${asymptote.placing ? "cursor-crosshair" : ""}`}
        onWheel={viewport.onWheel}
        {...viewport.zoomHandlers}
      >
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={viewport.visible} onClick={asymptote.onChartClick}>
            <XAxis dataKey="t" type="number" domain={["dataMin", "dataMax"]} tickFormatter={timeTick()} stroke="#52525b" fontSize={11} />
            <YAxis stroke="#52525b" fontSize={11} allowDecimals={false} />
            <RTooltip contentStyle={TOOLTIP_STYLE} labelFormatter={(t) => new Date(Number(t)).toLocaleString()} />
            {renderTimeAsymptoteLines(asymptote, "chart", viewport.bounds)}
            {renderTimeAsymptoteLines(globalAsymptote, "global", viewport.bounds)}
            <Bar dataKey="count" fill="#38bdf8" radius={[3, 3, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
        <ChartZoomSelection selection={viewport.selection} />
      </div>
    </div>
  );
}

export function ErrorRateWidget({
  data,
  hours: _hours,
}: {
  data: OverviewData;
  hours: number;
}) {
  const asymptote = useTimeAsymptote();
  const globalAsymptote = useGlobalTimeAsymptote();
  const points = data.buckets.map((b) => ({
    t: new Date(b.t).getTime(),
    rate: b.count > 0 ? Math.round((b.errors / b.count) * 1000) / 10 : 0,
  }));
  const viewport = useTimeViewport(points);
  return (
    <div className="flex h-72 flex-col">
      <AsymptoteControls
        state={asymptote}
        globalState={globalAsymptote}
        availableTimestamps={points.map((point) => point.t)}
        extraControls={viewport.controls}
      />
      <div
        className={`relative min-h-0 flex-1 ${asymptote.placing ? "cursor-crosshair" : ""}`}
        onWheel={viewport.onWheel}
        {...viewport.zoomHandlers}
      >
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={viewport.visible} onClick={asymptote.onChartClick}>
            <XAxis dataKey="t" type="number" domain={["dataMin", "dataMax"]} tickFormatter={timeTick()} stroke="#52525b" fontSize={11} />
            <YAxis stroke="#52525b" fontSize={11} tickFormatter={(v) => `${v}%`} domain={[0, 100]} />
            <RTooltip contentStyle={TOOLTIP_STYLE} labelFormatter={(t) => new Date(Number(t)).toLocaleString()} />
            {renderTimeAsymptoteLines(asymptote, "chart", viewport.bounds)}
            {renderTimeAsymptoteLines(globalAsymptote, "global", viewport.bounds)}
            <Line type="monotone" dataKey="rate" stroke="#f87171" strokeWidth={1.5} dot={false} />
          </LineChart>
        </ResponsiveContainer>
        <ChartZoomSelection selection={viewport.selection} />
      </div>
    </div>
  );
}

export function PerApiLatencyWidget({ data }: { data: OverviewData }) {
  const rows = data.perRequest.slice(0, 10).map((r) => ({
    name:
      r.requestName.length > 24
        ? `${r.requestName.slice(0, 22)}…`
        : r.requestName,
    avg: r.avgMs,
    p95: r.p95Ms,
  }));
  return (
    <div
      className="h-72"
      title="Average and percentile durations use only HTTP 200 responses."
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout="vertical">
          <XAxis type="number" stroke="#52525b" fontSize={11} tickFormatter={(v) => `${v}ms`} />
          <YAxis type="category" dataKey="name" stroke="#52525b" fontSize={11} width={130} />
          <RTooltip contentStyle={TOOLTIP_STYLE} formatter={(value, name) => [formatMs(Number(value ?? 0)), String(name) === "avg" ? "avg (HTTP 200 only)" : "p95 (HTTP 200 only)"]} />
          <Legend iconSize={8} wrapperStyle={{ fontSize: 11, color: "#a1a1aa" }} />
          <Bar dataKey="avg" name="avg · HTTP 200" fill="#a78bfa" radius={[0, 3, 3, 0]} />
          <Bar dataKey="p95" name="p95 · HTTP 200" fill="#fbbf24" radius={[0, 3, 3, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ResponseSizeWidget({
  data,
  hours: _hours,
}: {
  data: OverviewData;
  hours: number;
}) {
  const asymptote = useTimeAsymptote();
  const globalAsymptote = useGlobalTimeAsymptote();
  const series = data.series.map((point) => ({
    ...point,
    t: new Date(point.t).getTime(),
  }));
  const viewport = useTimeViewport(series);
  return (
    <div className="flex h-72 flex-col">
      <AsymptoteControls
        state={asymptote}
        globalState={globalAsymptote}
        availableTimestamps={series.map((point) => point.t)}
        extraControls={viewport.controls}
      />
      <div
        className={`relative min-h-0 flex-1 ${asymptote.placing ? "cursor-crosshair" : ""}`}
        onWheel={viewport.onWheel}
        {...viewport.zoomHandlers}
      >
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={viewport.visible} onClick={asymptote.onChartClick}>
            <XAxis dataKey="t" type="number" domain={["dataMin", "dataMax"]} tickFormatter={timeTick()} stroke="#52525b" fontSize={11} />
            <YAxis stroke="#52525b" fontSize={11} tickFormatter={(v) => formatBytes(v)} />
            <RTooltip contentStyle={TOOLTIP_STYLE} labelFormatter={(t) => new Date(Number(t)).toLocaleString()} />
            {renderTimeAsymptoteLines(asymptote, "chart", viewport.bounds)}
            {renderTimeAsymptoteLines(globalAsymptote, "global", viewport.bounds)}
            <Line type="monotone" dataKey="responseSize" stroke="#38bdf8" strokeWidth={1.5} dot={<StatusDot />} activeDot={<StatusDot />} />
          </LineChart>
        </ResponsiveContainer>
        <ChartZoomSelection selection={viewport.selection} />
      </div>
    </div>
  );
}

export function PerRequestTableWidget({ data }: { data: OverviewData }) {
  return (
    <div className="max-h-72 overflow-y-auto pr-1">
      <Table>
        <TableHeader className="sticky top-0 z-10 bg-zinc-900">
          <TableRow className="border-zinc-800">
            <TableHead>Request</TableHead>
            <TableHead className="text-right">Calls</TableHead>
            <TableHead className="text-right" title="HTTP 200 responses only">Avg</TableHead>
            <TableHead className="text-right" title="HTTP 200 responses only">p95</TableHead>
            <TableHead className="text-right">Fail %</TableHead>
            <TableHead className="text-right">Last</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.perRequest.map((r) => (
            <TableRow key={`${r.requestId}-${r.requestName}`} className="border-zinc-800">
              <TableCell className="max-w-48 truncate font-medium">{r.requestName}</TableCell>
              <TableCell className="text-right">{r.count}</TableCell>
              <TableCell className="text-right">{formatMs(r.avgMs)}</TableCell>
              <TableCell className="text-right">{formatMs(r.p95Ms)}</TableCell>
              <TableCell className="text-right">{r.failureRate}%</TableCell>
              <TableCell className="text-right">
                <Badge
                  variant="outline"
                  className={`font-mono text-[10px] ${statusClassName(r.lastStatus)}`}
                >
                  {r.lastStatus ?? "ERR"}
                </Badge>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export function StatusCodesWidget({ data }: { data: OverviewData }) {
  return (
    <div className="h-72">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data.statusCodes} layout="vertical">
          <XAxis type="number" stroke="#52525b" fontSize={11} />
          <YAxis type="category" dataKey="code" stroke="#52525b" fontSize={11} width={45} />
          <RTooltip contentStyle={TOOLTIP_STYLE} />
          <Bar dataKey="count" fill="#8b5cf6" radius={[0, 4, 4, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
