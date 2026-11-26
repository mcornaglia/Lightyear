import {
  memo,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  Activity,
  ArrowDownToLine,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Gauge,
  GripVertical,
  LayoutGrid,
  Plus,
  Timer,
  WifiOff,
  Zap,
} from "lucide-react";
import { trpc } from "@/providers/trpc";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatMs } from "@/lib/format";
import { TreeSelect } from "@/components/tree-pick";
import { requestItems } from "@/lib/request-items";
import {
  ErrorRateWidget,
  LatencyWidget,
  PerApiLatencyWidget,
  PerRequestTableWidget,
  ResponseSizeWidget,
  StatusCodesWidget,
  StatusDistWidget,
  VolumeWidget,
  WidgetCard,
  type OverviewData,
} from "@/components/metrics-widgets";

// ---------------------------------------------------------------------------
// Widget catalog & persisted layout
// ---------------------------------------------------------------------------

type WidgetDef = {
  id: string;
  title: string;
  /** Default column span inside the 12-column widget grid. */
  span: WidgetSize;
  render: (data: OverviewData, hours: number) => ReactNode;
};

type WidgetSize = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;
type DropSide = "left" | "right" | "top" | "bottom";
type DropTarget = {
  id: string;
  side: DropSide;
  placement?: { column: number; row: number; span: number };
};
type GridDropRow = {
  top: number;
  bottom: number;
  widgets: Array<{ id: string; start: number; span: number }>;
};
type GridDropGeometry = {
  grid: HTMLElement;
  rect: DOMRect;
  gap: number;
  columnCount: number;
  rows: GridDropRow[];
};
type DragPreview = { size: WidgetSize; height: number };

function sameDropTarget(a: DropTarget | null, b: DropTarget | null) {
  return Boolean(
    a &&
      b &&
      a.id === b.id &&
      a.side === b.side &&
      a.placement?.column === b.placement?.column &&
      a.placement?.row === b.placement?.row &&
      a.placement?.span === b.placement?.span,
  );
}

const WIDGET_SPAN_CLASSES: Record<WidgetSize, string> = {
  1: "lg:col-span-1",
  2: "lg:col-span-2",
  3: "lg:col-span-3",
  4: "lg:col-span-4",
  5: "lg:col-span-5",
  6: "lg:col-span-6",
  7: "lg:col-span-7",
  8: "lg:col-span-8",
  9: "lg:col-span-9",
  10: "lg:col-span-10",
  11: "lg:col-span-11",
  12: "lg:col-span-12",
};
const KPI_SPAN_CLASSES: Record<WidgetSize, string> = {
  1: "lg:col-span-1",
  2: "lg:col-span-2",
  3: "lg:col-span-3",
  4: "lg:col-span-4",
  5: "lg:col-span-5",
  6: "lg:col-span-6",
  7: "lg:col-span-7",
  8: "lg:col-span-8",
  9: "lg:col-span-9",
  10: "lg:col-span-10",
  11: "lg:col-span-11",
  12: "lg:col-span-12",
};
const WIDGET_SIZES: WidgetSize[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const ROW_HEIGHT = 20;
const HEIGHT_STEP = ROW_HEIGHT;

function WidgetDropPlaceholder({
  size,
  height,
  target,
  side,
  title,
  grid = "main",
  placement,
}: DragPreview & {
  target: string;
  side: DropSide;
  title: string;
  grid?: "main" | "kpi";
  placement?: DropTarget["placement"];
}) {
  const activeLabel = side === "left" || side === "top" ? "before" : "after";
  return (
    <div
      data-drop-target={target}
      data-drop-side={side}
      aria-label={`Drop widget ${activeLabel} ${title}`}
      className={`${grid === "kpi" ? KPI_SPAN_CLASSES[size] : WIDGET_SPAN_CLASSES[size]} flex flex-col items-center justify-center rounded-lg border border-dashed border-violet-400 bg-violet-400/10 text-violet-200 shadow-[inset_0_0_0_1px_rgba(139,92,246,0.22)]`}
      style={{
        height,
        ...(placement
          ? {
              gridColumn: `${placement.column} / span ${placement.span}`,
              gridRow: placement.row,
            }
          : {}),
      }}
    >
      <ArrowDownToLine className="mb-2 h-5 w-5" />
      <span className="text-xs font-semibold uppercase tracking-[0.16em]">Drop widget here</span>
      <span className="mt-1 text-[11px] text-violet-300/80">
        {size} columns · {activeLabel} {title}
      </span>
    </div>
  );
}

const WIDGET_CATALOG: WidgetDef[] = [
  {
    id: "latency",
    title: "Latency over time",
    span: 8,
    render: (d, h) => <LatencyWidget data={d} hours={h} />,
  },
  {
    id: "statusDist",
    title: "Status distribution",
    span: 4,
    render: (d) => <StatusDistWidget data={d} />,
  },
  {
    id: "volume",
    title: "Call volume over time",
    span: 6,
    render: (d, h) => <VolumeWidget data={d} hours={h} />,
  },
  {
    id: "errorRate",
    title: "Error rate over time",
    span: 6,
    render: (d, h) => <ErrorRateWidget data={d} hours={h} />,
  },
  {
    id: "perApiLatency",
    title: "Per-API latency comparison",
    span: 6,
    render: (d) => <PerApiLatencyWidget data={d} />,
  },
  {
    id: "responseSize",
    title: "Response size over time",
    span: 6,
    render: (d, h) => <ResponseSizeWidget data={d} hours={h} />,
  },
  {
    id: "perRequestTable",
    title: "Per request",
    span: 8,
    render: (d) => <PerRequestTableWidget data={d} />,
  },
  {
    id: "statusCodes",
    title: "Status codes",
    span: 4,
    render: (d) => <StatusCodesWidget data={d} />,
  },
];

// Metrics-level drag/resize state changes frequently. Keep expensive Recharts
// trees out of those renders; they only need to update when data or the time
// range changes.
const MemoizedWidgetBody = memo(function MemoizedWidgetBody({
  id,
  data,
  hours,
}: {
  id: string;
  data: OverviewData;
  hours: number;
}) {
  const widget = WIDGET_CATALOG.find((candidate) => candidate.id === id);
  return widget ? widget.render(data, hours) : null;
});

const DEFAULT_LAYOUT = WIDGET_CATALOG.map((w) => w.id);
const DEFAULT_KPI_LAYOUT = [
  "kpi-totalCalls",
  "kpi-successRate",
  "kpi-errorRate",
  "kpi-avgLatency",
  "kpi-p50Latency",
  "kpi-p95Latency",
  "kpi-maxLatency",
  "kpi-networkErrors",
];
const KPI_TITLES: Record<string, string> = {
  "kpi-totalCalls": "Total calls",
  "kpi-successRate": "Success rate",
  "kpi-errorRate": "Error rate",
  "kpi-avgLatency": "Avg latency",
  "kpi-p50Latency": "p50 latency",
  "kpi-p95Latency": "p95 latency",
  "kpi-maxLatency": "Max latency",
  "kpi-networkErrors": "Network errors",
};

// Persisted dashboard layout: ordered widget ids. Bump the version when the
// catalog changes; removed widgets must NOT reappear, so unknown ids are
// dropped but missing ones are never auto-appended.
const LAYOUT_KEY = "aw.metrics.layout.v1";
const KPI_LAYOUT_KEY = "aw.metrics.kpi-layout.v1";
const SIZES_KEY = "aw.metrics.sizes.v1";
const HEIGHTS_KEY = "aw.metrics.heights.v1";

function loadLayout(): string[] {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const known = new Set(DEFAULT_LAYOUT);
        const ids = parsed.filter(
          (id): id is string => typeof id === "string" && known.has(id),
        );
        if (ids.length > 0) return ids;
      }
    }
  } catch {
    /* ignore */
  }
  return DEFAULT_LAYOUT;
}

function saveLayout(ids: string[]) {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(ids));
  } catch {
    /* ignore */
  }
}

function loadKpiLayout(): string[] {
  try {
    const raw = localStorage.getItem(KPI_LAYOUT_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) {
      const known = new Set(DEFAULT_KPI_LAYOUT);
      const ids = parsed.filter((id): id is string => typeof id === "string" && known.has(id));
      if (ids.length === DEFAULT_KPI_LAYOUT.length) return ids;
    }
  } catch {
    /* ignore */
  }
  return DEFAULT_KPI_LAYOUT;
}

function saveKpiLayout(ids: string[]) {
  try {
    localStorage.setItem(KPI_LAYOUT_KEY, JSON.stringify(ids));
  } catch {
    /* ignore */
  }
}

function loadSizes(): Record<string, WidgetSize> {
  try {
    const raw = localStorage.getItem(SIZES_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        ([, size]) => typeof size === "number" && WIDGET_SIZES.includes(size as WidgetSize),
      ),
    ) as Record<string, WidgetSize>;
  } catch {
    return {};
  }
}

function saveSizes(sizes: Record<string, WidgetSize>) {
  try {
    localStorage.setItem(SIZES_KEY, JSON.stringify(sizes));
  } catch {
    /* ignore */
  }
}

function loadHeights(): Record<string, number> {
  try {
    const raw = localStorage.getItem(HEIGHTS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        ([, height]) => typeof height === "number" && height >= 40 && height <= 900,
      ),
    ) as Record<string, number>;
  } catch {
    return {};
  }
}

function saveHeights(heights: Record<string, number>) {
  try {
    localStorage.setItem(HEIGHTS_KEY, JSON.stringify(heights));
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// KPI strip
// ---------------------------------------------------------------------------

function KpiCard({
  id,
  title,
  value,
  icon: Icon,
  sub,
  accent,
  iconColor,
  valueColor,
  titleHint,
  size,
  height,
  isResizing,
  onResizeStart,
  onResizeConfirm,
  onMoveStart,
}: {
  id: string;
  title: string;
  value: string;
  icon: typeof Gauge;
  sub?: string;
  accent: string;
  iconColor: string;
  valueColor: string;
  titleHint?: string;
  size: WidgetSize;
  height?: number;
  isResizing: boolean;
  onResizeStart: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onResizeConfirm: () => void;
  onMoveStart: (event: ReactPointerEvent<HTMLButtonElement>) => void;
}) {
  return (
    <div data-widget-id={id} className={`${KPI_SPAN_CLASSES[size]} relative`} style={height ? { height } : undefined}>
      <Card className={`group relative h-full overflow-hidden border-zinc-800 border-l bg-zinc-900 py-2 gap-0 ${accent}`} title={titleHint}>
        <CardHeader className="flex flex-row items-center gap-1.5 px-3 py-2">
          <button
            type="button"
            onPointerDown={onMoveStart}
            aria-label={`Move ${title} widget`}
            title="Drag to move KPI"
            className="touch-none cursor-grab rounded text-zinc-600 hover:text-zinc-400 active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
          >
            <GripVertical className="h-3.5 w-3.5" />
          </button>
          <CardTitle className="min-w-0 flex-1 text-[11px] font-medium text-zinc-500">
            {title}
          </CardTitle>
          <Icon className={`h-3.5 w-3.5 ${iconColor}`} />
        </CardHeader>
        <CardContent className="min-h-0 flex-1 overflow-hidden px-3 pb-3 pt-0">
          <div className={`text-xl font-bold ${valueColor}`}>{value}</div>
          {sub && <div className="mt-0.5 truncate text-[11px] text-zinc-500">{sub}</div>}
        </CardContent>
        {isResizing && (
          <div className="pointer-events-none absolute right-1 top-1 rounded border border-violet-400/40 bg-zinc-950/90 px-1.5 py-0.5 text-[10px] text-violet-200">
            {size} col · {height ? Math.round(height / ROW_HEIGHT) : "—"} rows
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
          title="Drag to resize KPI, then release the mouse button"
          className={`absolute bottom-1 right-1 z-10 h-5 w-5 touch-none cursor-se-resize rounded-sm opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${isResizing ? "bg-violet-400/20 opacity-100" : "hover:bg-zinc-700/60"}`}
        >
          <span className="pointer-events-none absolute bottom-1 right-1 h-2 w-2 border-b border-r border-zinc-400" />
        </button>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function Metrics() {
  const [hours, setHours] = useState(24);
  // Support deep links like /metrics?request=42 (from the request editor's
  // History button) by pre-selecting the API filter from the URL.
  const [requestFilter, setRequestFilter] = useState<string>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const instance = params.get("instance");
      if (instance && /^\d+$/.test(instance)) return `i:${instance}`;
      const request = params.get("request");
      return request && /^\d+$/.test(request) ? `r:${request}` : "all";
    } catch {
      return "all";
    }
  });
  const requestsQuery = trpc.requests.listAll.useQuery();
  const instancesQuery = trpc.requestInstances.listAll.useQuery();
  const filteredRequest = requestsQuery.data?.find((r) => requestFilter === `r:${r.id}`);
  const filteredInstance = instancesQuery.data?.find((i) => requestFilter === `i:${i.id}`);
  const requestFilterLabel = filteredRequest
    ? `${filteredRequest.method} ${filteredRequest.name}`
    : filteredInstance ? `Instance · ${filteredInstance.name}` : "";
  const overview = trpc.metrics.overview.useQuery(
    {
      hours,
      requestId: requestFilter.startsWith("r:")
        ? Number(requestFilter.slice(2))
        : undefined,
      instanceId: requestFilter.startsWith("i:")
        ? Number(requestFilter.slice(2))
        : undefined,
    },
    { refetchInterval: 10000 },
  );
  const data = overview.data;

  // Widget layout (ordered ids), widths, and the widget currently being moved.
  const [layout, setLayout] = useState<string[]>(() => loadLayout());
  const [kpiLayout, setKpiLayout] = useState<string[]>(() => loadKpiLayout());
  const [sizes, setSizes] = useState<Record<string, WidgetSize>>(() => loadSizes());
  const [heights, setHeights] = useState<Record<string, number>>(() => loadHeights());
  const [dragWidgetId, setDragWidgetId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [dragPreview, setDragPreview] = useState<DragPreview | null>(null);
  const [resizingWidgetId, setResizingWidgetId] = useState<string | null>(null);
  const [resizePreviewSize, setResizePreviewSize] = useState<WidgetSize | null>(null);
  const [resizePreviewHeight, setResizePreviewHeight] = useState<number | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const dragGeometryRef = useRef<GridDropGeometry | null>(null);
  const resizeRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    startWidth: number;
    startHeight: number;
    columnPitch: number;
    minHeight: number;
  } | null>(null);
  const resizeFrameRef = useRef<number | null>(null);
  const resizePointerRef = useRef<{ x: number; y: number } | null>(null);
  const resizePreviewSizeRef = useRef<WidgetSize | null>(null);
  const resizePreviewHeightRef = useRef<number | null>(null);

  useEffect(() => {
    saveLayout(layout);
  }, [layout]);
  useEffect(() => {
    saveKpiLayout(kpiLayout);
  }, [kpiLayout]);
  useEffect(() => {
    saveSizes(sizes);
  }, [sizes]);
  useEffect(() => {
    saveHeights(heights);
  }, [heights]);

  const removeWidget = (id: string) =>
    setLayout((prev) => prev.filter((w) => w !== id));
  const addWidget = (id: string) =>
    setLayout((prev) => (prev.includes(id) ? prev : [...prev, id]));
  const moveWidget = (source: string, target: string, side: DropSide) =>
    setLayout((prev) => {
      const i = prev.indexOf(source);
      const j = prev.indexOf(target);
      if (i < 0 || j < 0 || i === j) return prev;
      const next = [...prev];
      next.splice(i, 1);
      if (target === "__end__") {
        next.push(source);
        return next;
      }
      const targetIndex = next.indexOf(target);
      const insertAfter = side === "right" || side === "bottom";
      next.splice(targetIndex + (insertAfter ? 1 : 0), 0, source);
      return next;
    });
  const moveKpiWidget = (source: string, target: string, side: DropSide) =>
    setKpiLayout((prev) => {
      const i = prev.indexOf(source);
      if (i < 0) return prev;
      const next = [...prev];
      next.splice(i, 1);
      if (target === "__kpi_end__") {
        next.push(source);
        return next;
      }
      const targetIndex = next.indexOf(target);
      if (targetIndex < 0) return prev;
      next.splice(targetIndex + (side === "right" || side === "bottom" ? 1 : 0), 0, source);
      return next;
    });

  const finishResize = () => {
    if (resizeFrameRef.current !== null) {
      cancelAnimationFrame(resizeFrameRef.current);
      resizeFrameRef.current = null;
    }
    const current = resizeRef.current;
    if (current) {
      const previewSize = resizePreviewSizeRef.current;
      const previewHeight = resizePreviewHeightRef.current;
      if (previewSize !== null) {
        setSizes((prev) =>
          prev[current.id] === previewSize ? prev : { ...prev, [current.id]: previewSize },
        );
      }
      if (previewHeight !== null) {
        setHeights((prev) =>
          prev[current.id] === previewHeight ? prev : { ...prev, [current.id]: previewHeight },
        );
      }
    }
    resizePointerRef.current = null;
    resizeRef.current = null;
    resizePreviewSizeRef.current = null;
    resizePreviewHeightRef.current = null;
    setResizingWidgetId(null);
    setResizePreviewSize(null);
    setResizePreviewHeight(null);
  };

  const beginResize = (id: string, size: WidgetSize, event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus();
    const widget = event.currentTarget.closest<HTMLElement>("[data-widget-id]");
    if (!widget) return;
    const grid = widget.closest<HTMLElement>("[data-resize-grid]") ?? gridRef.current;
    const gridWidth = grid?.getBoundingClientRect().width ?? widget.getBoundingClientRect().width;
    resizeRef.current = {
      id,
      startX: event.clientX,
      startY: event.clientY,
      startWidth: widget.getBoundingClientRect().width,
      startHeight: widget.getBoundingClientRect().height,
      columnPitch: (gridWidth - 12 * 11) / 12 + 12,
      minHeight: ROW_HEIGHT,
    };
    setResizingWidgetId(id);
    resizePreviewSizeRef.current = size;
    resizePreviewHeightRef.current = heights[id] ?? widget.getBoundingClientRect().height;
    setResizePreviewSize(size);
    setResizePreviewHeight(heights[id] ?? widget.getBoundingClientRect().height);
  };

  const kpiProps = (id: string) => ({
    id,
    size: resizePreviewSize && resizingWidgetId === id ? resizePreviewSize : sizes[id] ?? 1,
    height: resizePreviewHeight && resizingWidgetId === id ? resizePreviewHeight : heights[id],
    isResizing: resizingWidgetId === id,
    onResizeStart: (event: ReactPointerEvent<HTMLButtonElement>) =>
      beginResize(id, sizes[id] ?? 1, event),
    onResizeConfirm: finishResize,
    onMoveStart: (event: ReactPointerEvent<HTMLButtonElement>) => {
      event.preventDefault();
      setDropTarget(null);
      dragGeometryRef.current = null;
      const widget = event.currentTarget.closest<HTMLElement>("[data-widget-id]");
      setDragPreview({ size: sizes[id] ?? 1, height: widget?.getBoundingClientRect().height ?? 80 });
      setDragWidgetId(id);
      dragGeometryRef.current = null;
    },
  });

  const findEmptyDropTarget = (
    event: PointerEvent,
    grid: HTMLElement,
    isKpi: boolean,
  ): DropTarget | null => {
    if (!dragWidgetId || !dragPreview) return null;
    if (!grid) return null;
    let geometry = dragGeometryRef.current;
    if (!geometry || geometry.grid !== grid) {
      const gridRect = grid.getBoundingClientRect();
      const styles = getComputedStyle(grid);
      const gap = Number.parseFloat(styles.columnGap) || 0;
      const repeatedColumns = styles.gridTemplateColumns.match(/repeat\(\s*(\d+)/);
      const columnCount = Math.max(
        1,
        repeatedColumns ? Number(repeatedColumns[1]) : styles.gridTemplateColumns.split(" ").length,
      );
      const rows = new Map<number, GridDropRow>();
      const columnPitch = (gridRect.width - gap * (columnCount - 1)) / columnCount + gap;
      for (const element of grid.querySelectorAll<HTMLElement>("[data-widget-id]")) {
        const id = element.dataset.widgetId;
        if (!id || id === dragWidgetId) continue;
        const rect = element.getBoundingClientRect();
        const rowTop = Math.round(rect.top);
        const start = Math.max(
          0,
          Math.min(columnCount - 1, Math.round((rect.left - gridRect.left) / columnPitch)),
        );
        const span = Math.max(
          1,
          Math.min(columnCount - start, Math.round((rect.width + gap) / columnPitch)),
        );
        const row = rows.get(rowTop) ?? { top: rect.top, bottom: rect.bottom, widgets: [] };
        row.bottom = Math.max(row.bottom, rect.bottom);
        row.widgets.push({ id, start, span });
        rows.set(rowTop, row);
      }
      geometry = {
        grid,
        rect: gridRect,
        gap,
        columnCount,
        rows: [...rows.values()].sort((a, b) => a.top - b.top),
      };
      dragGeometryRef.current = geometry;
    }
    const { rect: gridRect, columnCount, rows: orderedRows } = geometry;
    if (
      event.clientX < gridRect.left ||
      event.clientX > gridRect.right ||
      event.clientY < gridRect.top ||
      event.clientY > gridRect.bottom
    ) {
      return null;
    }

    const { gap } = geometry;
    const columnPitch = (gridRect.width - gap * (columnCount - 1)) / columnCount + gap;
    const pointerColumn = Math.max(
      0,
      Math.min(columnCount - 1, Math.floor((event.clientX - gridRect.left) / columnPitch)),
    );
    const draggedSpan = columnCount === 12 ? dragPreview.size : 1;
    const endId = isKpi ? "__kpi_end__" : "__end__";
    if (orderedRows.length === 0) return { id: endId, side: "bottom" };
    const rowIndex = orderedRows.reduce((index, currentRow, currentIndex) =>
      event.clientY >= currentRow.top ? currentIndex : index,
    0);
    const row = orderedRows[rowIndex];
    if (event.clientY > row.bottom && rowIndex === orderedRows.length - 1) {
      return { id: endId, side: "bottom" };
    }

    const occupied = Array.from({ length: columnCount }, () => false);
    for (const widget of row.widgets) {
      for (let column = widget.start; column < widget.start + widget.span; column += 1) {
        occupied[column] = true;
      }
    }
    const runs: Array<{ start: number; end: number }> = [];
    let runStart: number | null = null;
    for (let column = 0; column <= columnCount; column += 1) {
      if (column < columnCount && !occupied[column]) {
        runStart ??= column;
      } else if (runStart !== null) {
        runs.push({ start: runStart, end: column - 1 });
        runStart = null;
      }
    }
    const run = runs.find(
      (candidate) =>
        candidate.end - candidate.start + 1 >= draggedSpan &&
        pointerColumn >= candidate.start &&
        pointerColumn <= candidate.end,
    );
    if (!run) return null;

    const dropStart = Math.max(
      run.start,
      Math.min(pointerColumn - Math.floor(draggedSpan / 2), run.end - draggedSpan + 1),
    );
    const targetInRow = [...row.widgets]
      .sort((a, b) => a.start - b.start)
      .find((widget) => widget.start > dropStart);
    const placement = {
      column: dropStart + 1,
      row: rowIndex + 1,
      span: draggedSpan,
    };
    if (targetInRow) return { id: targetInRow.id, side: "left", placement };

    const nextRow = orderedRows[rowIndex + 1];
    const nextRowTarget = nextRow?.widgets.slice().sort((a, b) => a.start - b.start)[0];
    if (nextRowTarget) return { id: nextRowTarget.id, side: "top", placement };
    return { id: endId, side: "bottom", placement };
  };

  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      if (resizeRef.current) {
        resizePointerRef.current = { x: event.clientX, y: event.clientY };
        if (resizeFrameRef.current === null) {
          resizeFrameRef.current = requestAnimationFrame(() => {
            resizeFrameRef.current = null;
            const current = resizeRef.current;
            const pointer = resizePointerRef.current;
            if (!current || !pointer) return;
            const nextSize = Math.max(
                1,
              Math.min(
                12,
                Math.round(
                  (current.startWidth + pointer.x - current.startX) / current.columnPitch,
                ),
              ),
            ) as WidgetSize;
            resizePreviewSizeRef.current = nextSize;
            setResizePreviewSize(nextSize);
            const nextHeight = Math.max(
                current.minHeight,
              Math.min(
                900,
                Math.round((current.startHeight + pointer.y - current.startY) / HEIGHT_STEP) *
                  HEIGHT_STEP,
              ),
            );
            resizePreviewHeightRef.current = nextHeight;
            setResizePreviewHeight(nextHeight);
          });
        }
        return;
      }
      if (!dragWidgetId) return;
      const element = document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null;
      const placeholder = element?.closest<HTMLElement>("[data-drop-target]");
      if (placeholder) {
        const id = placeholder.dataset.dropTarget;
        const side = placeholder.dataset.dropSide as DropSide | undefined;
        if (id && side && id !== dragWidgetId) {
          setDropTarget((current) =>
            current?.id === id && current.side === side ? current : { id, side },
          );
          return;
        }
      }
      const widget = element?.closest<HTMLElement>("[data-widget-id]");
      const id = widget?.dataset.widgetId;
      if (!widget || !id || id === dragWidgetId) {
        const emptyGrid = element?.closest<HTMLElement>("[data-empty-drop]");
        if (emptyGrid) {
          const isKpi = dragWidgetId?.startsWith("kpi-") ?? false;
          const emptyTarget = findEmptyDropTarget(event, emptyGrid, isKpi) ?? {
            id: isKpi ? "__kpi_end__" : "__end__",
            side: "bottom" as const,
          };
          setDropTarget((current) =>
            sameDropTarget(current, emptyTarget) ? current : emptyTarget,
          );
          return;
        }
        setDropTarget(null);
        dragGeometryRef.current = null;
        return;
      }
      const rect = widget.getBoundingClientRect();
      const distances = [
        { side: "left" as const, distance: event.clientX - rect.left },
        { side: "right" as const, distance: rect.right - event.clientX },
        { side: "top" as const, distance: event.clientY - rect.top },
        { side: "bottom" as const, distance: rect.bottom - event.clientY },
      ];
      const side = distances.reduce((nearest, current) =>
        current.distance < nearest.distance ? current : nearest,
      ).side;
      setDropTarget((current) =>
        current?.id === id && current.side === side ? current : { id, side },
      );
    };
    const stopMoving = () => {
      if (resizeRef.current) {
        if (resizeFrameRef.current !== null) {
          cancelAnimationFrame(resizeFrameRef.current);
          resizeFrameRef.current = null;
        }
        finishResize();
        return;
      }
      if (dragWidgetId && dropTarget) {
        if (dragWidgetId.startsWith("kpi-") && dropTarget.id.startsWith("kpi-")) {
          moveKpiWidget(dragWidgetId, dropTarget.id, dropTarget.side);
        } else if (dragWidgetId.startsWith("kpi-") && dropTarget.id === "__kpi_end__") {
          moveKpiWidget(dragWidgetId, dropTarget.id, dropTarget.side);
        } else if (!dragWidgetId.startsWith("kpi-") && dropTarget.id === "__end__") {
          moveWidget(dragWidgetId, dropTarget.id, dropTarget.side);
        } else if (!dragWidgetId.startsWith("kpi-") && dropTarget.id.startsWith("kpi-")) {
          // Keep KPI and chart-widget groups independent.
        } else {
          moveWidget(dragWidgetId, dropTarget.id, dropTarget.side);
        }
      }
      setDragWidgetId(null);
      setDropTarget(null);
      setDragPreview(null);
      finishResize();
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", stopMoving, { once: true });
    window.addEventListener("pointercancel", stopMoving, { once: true });
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", stopMoving);
      window.removeEventListener("pointercancel", stopMoving);
    };
  }, [dragWidgetId, dropTarget]);

  const addableWidgets = WIDGET_CATALOG.filter((w) => !layout.includes(w.id));

  const okCalls = data ? data.statusClasses.s2xx + data.statusClasses.s3xx : 0;
  const failedCalls = data
    ? data.statusClasses.s4xx +
      data.statusClasses.s5xx +
      data.statusClasses.networkError
    : 0;
  const successRate =
    data && data.totalCalls > 0
      ? ((okCalls / data.totalCalls) * 100).toFixed(1)
      : "0.0";
  const errorRate =
    data && data.totalCalls > 0
      ? ((failedCalls / data.totalCalls) * 100).toFixed(1)
      : "0.0";

  const renderKpi = (id: string) => {
    const props = kpiProps(id);
    switch (id) {
      case "kpi-totalCalls": return <KpiCard {...props} title="Total calls" value={String(data?.totalCalls ?? 0)} icon={Activity} sub={`${data?.perRequest.length ?? 0} APIs`} accent="border-l-sky-500" iconColor="text-sky-400" valueColor="text-sky-300" onMoveStart={props.onMoveStart} />;
      case "kpi-successRate": return <KpiCard {...props} title="Success rate" value={`${successRate}%`} icon={CheckCircle2} sub={`${okCalls} ok`} accent="border-l-emerald-500" iconColor="text-emerald-400" valueColor="text-emerald-400" onMoveStart={props.onMoveStart} />;
      case "kpi-errorRate": return <KpiCard {...props} title="Error rate" value={`${errorRate}%`} icon={AlertTriangle} sub={`${failedCalls} failed`} accent="border-l-red-500" iconColor="text-red-400" valueColor="text-red-400" onMoveStart={props.onMoveStart} />;
      case "kpi-avgLatency": return <KpiCard {...props} title="Avg latency" value={formatMs(data?.avgMs ?? 0)} icon={Gauge} sub={`min ${formatMs(data?.minMs ?? 0)}`} accent="border-l-violet-500" iconColor="text-violet-400" valueColor="text-violet-300" titleHint="Average and minimum latency use only HTTP 200 responses (101 for WebSocket requests)." onMoveStart={props.onMoveStart} />;
      case "kpi-p50Latency": return <KpiCard {...props} title="p50 latency" value={formatMs(data?.p50Ms ?? 0)} icon={Clock} sub="median" accent="border-l-teal-500" iconColor="text-teal-400" valueColor="text-teal-300" titleHint="Latency percentiles use only HTTP 200 responses (101 for WebSocket requests)." onMoveStart={props.onMoveStart} />;
      case "kpi-p95Latency": return <KpiCard {...props} title="p95 latency" value={formatMs(data?.p95Ms ?? 0)} icon={Timer} sub="95th percentile" accent="border-l-amber-500" iconColor="text-amber-400" valueColor="text-amber-300" titleHint="Latency percentiles use only HTTP 200 responses (101 for WebSocket requests)." onMoveStart={props.onMoveStart} />;
      case "kpi-maxLatency": return <KpiCard {...props} title="Max latency" value={formatMs(data?.maxMs ?? 0)} icon={Zap} sub="slowest call" accent="border-l-orange-500" iconColor="text-orange-400" valueColor="text-orange-300" titleHint="Maximum latency uses only HTTP 200 responses." onMoveStart={props.onMoveStart} />;
      case "kpi-networkErrors": return <KpiCard {...props} title="Network errors" value={String(data?.statusClasses.networkError ?? 0)} icon={WifiOff} sub="no response" accent="border-l-zinc-500" iconColor="text-zinc-400" valueColor="text-zinc-300" onMoveStart={props.onMoveStart} />;
      default: return null;
    }
  };

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="mb-5 flex items-center justify-between">
        <h1 className="text-lg font-semibold">Metrics</h1>
        <div className="flex items-center gap-2">
          <TreeSelect
            className="w-56"
            align="right"
            placeholder="All requests"
            search
            label={requestFilterLabel}
            remember="ly.metrics-pick.collapsed"
            items={requestItems(requestsQuery.data ?? [], instancesQuery.data ?? [])}
            value={requestFilter === "all" ? [] : [requestFilter.replace(/^r:/, "request:").replace(/^i:/, "instance:")]}
            onChange={([id]) => setRequestFilter(id ? id.replace(/^request:/, "r:").replace(/^instance:/, "i:") : "all")}
          />
          <Select
            value={String(hours)}
            onValueChange={(v) => setHours(Number(v))}
          >
            <SelectTrigger className="h-8 w-40 bg-zinc-900">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="1">Last hour</SelectItem>
              <SelectItem value="24">Last 24 hours</SelectItem>
              <SelectItem value="168">Last 7 days</SelectItem>
              <SelectItem value="720">Last 30 days</SelectItem>
            </SelectContent>
          </Select>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="h-8"
                title="Add or reset dashboard widgets"
              >
                <Plus className="mr-1 h-4 w-4" />
                Add widget
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="border-zinc-800 bg-zinc-900 text-zinc-100"
            >
              {addableWidgets.length === 0 && (
                <DropdownMenuItem disabled>All widgets added</DropdownMenuItem>
              )}
              {addableWidgets.map((w) => (
                <DropdownMenuItem
                  key={w.id}
                  className="cursor-pointer"
                  onSelect={() => addWidget(w.id)}
                >
                  <LayoutGrid className="mr-2 h-3.5 w-3.5 text-zinc-400" />
                  {w.title}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="cursor-pointer"
                onSelect={() => {
                  setLayout(DEFAULT_LAYOUT);
                  setKpiLayout(DEFAULT_KPI_LAYOUT);
                  setSizes({});
                  setHeights({});
                }}
              >
                Reset layout
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {!data || data.totalCalls === 0 ? (
        <div className="flex h-64 items-center justify-center rounded-lg border border-dashed border-zinc-800 text-sm text-zinc-600">
          No requests recorded in this window yet — run some APIs from the
          Workspace.
        </div>
      ) : (
        <>
          {/* KPI strip */}
          <div
            ref={gridRef}
            data-resize-grid
            data-empty-drop={dragWidgetId ? "unified" : undefined}
            className="grid grid-cols-1 gap-3 lg:grid-cols-12"
          >
            {dragWidgetId && dragPreview && dropTarget?.placement && (
              <WidgetDropPlaceholder
                grid="main"
                size={dragPreview.size}
                height={dragPreview.height}
                target={dropTarget.id}
                side={dropTarget.side}
                title={KPI_TITLES[dropTarget.id] ?? WIDGET_CATALOG.find((widget) => widget.id === dropTarget.id)?.title ?? "open space"}
                placement={dropTarget.placement}
              />
            )}
            {kpiLayout.map((id) => {
              const isDragged = dragWidgetId === id;
              const previewIsBefore = dragWidgetId?.startsWith("kpi-") && dragPreview && dropTarget?.id === id &&
                (dropTarget.side === "left" || dropTarget.side === "top");
              const previewIsAfter = dragWidgetId?.startsWith("kpi-") && dragPreview && dropTarget?.id === id &&
                (dropTarget.side === "right" || dropTarget.side === "bottom");
              const placeholder = dragWidgetId?.startsWith("kpi-") && dragPreview && dropTarget && !dropTarget.placement ? (
                <WidgetDropPlaceholder
                  grid="kpi"
                  size={dragPreview.size}
                  height={dragPreview.height}
                  target={dropTarget.id}
                  side={dropTarget.side}
                  title={KPI_TITLES[dropTarget.id] ?? "open space"}
                  placement={dropTarget.placement}
                />
              ) : null;
              if (isDragged) return null;
              return (
                <div key={id} className="contents">
                  {previewIsBefore && placeholder}
                  {renderKpi(id)}
                  {previewIsAfter && placeholder}
                </div>
              );
            })}
            {dragWidgetId && dragPreview && dropTarget?.id === "__kpi_end__" && !dropTarget.placement && (
              <WidgetDropPlaceholder
                grid="kpi"
                size={dragPreview.size}
                height={dragPreview.height}
                target="__kpi_end__"
                side="bottom"
                title="open space"
                placement={dropTarget.placement}
              />
            )}
            {layout.map((id) => {
              const def = WIDGET_CATALOG.find((w) => w.id === id);
              if (!def) return null;
              const size = sizes[id] ?? def.span;
              const renderSize = resizePreviewSize && resizingWidgetId === id ? resizePreviewSize : size;
              const height = heights[id];
              const renderHeight = resizePreviewHeight && resizingWidgetId === id ? resizePreviewHeight : height;
              const isDragged = dragWidgetId === id;
              const previewIsBefore = dragWidgetId && !dragWidgetId.startsWith("kpi-") && dragPreview && dropTarget?.id === id &&
                (dropTarget.side === "left" || dropTarget.side === "top");
              const previewIsAfter = dragWidgetId && !dragWidgetId.startsWith("kpi-") && dragPreview && dropTarget?.id === id &&
                (dropTarget.side === "right" || dropTarget.side === "bottom");
              const placeholder = dragWidgetId && !dragWidgetId.startsWith("kpi-") && dragPreview && dropTarget && !dropTarget.placement ? (
                <WidgetDropPlaceholder
                  size={dragPreview.size}
                  height={dragPreview.height}
                  target={dropTarget.id}
                  side={dropTarget.side}
                  title={WIDGET_CATALOG.find((widget) => widget.id === dropTarget.id)?.title ?? "widget"}
                  placement={dropTarget.placement}
                />
              ) : null;
              if (isDragged) return null;
              return (
                <div key={id} className="contents">
                  {previewIsBefore && placeholder}
                  <div
                    data-widget-id={id}
                    className={`${WIDGET_SPAN_CLASSES[renderSize]} relative ${
                      dragWidgetId === id ? "opacity-40" : ""
                    } ${resizingWidgetId === id ? "will-change-[width,height]" : ""}`}
                    style={renderHeight ? { height: renderHeight } : undefined}
                  >
                    <WidgetCard
                      title={def.title}
                      onRemove={() => removeWidget(id)}
                      onMoveStart={(e: ReactPointerEvent<HTMLButtonElement>) => {
                        e.preventDefault();
                        setDropTarget(null);
                        const widget = e.currentTarget.closest<HTMLElement>("[data-widget-id]");
                        setDragPreview({ size, height: widget?.getBoundingClientRect().height ?? 320 });
                        setDragWidgetId(id);
                      }}
                      onResizeStart={(e: ReactPointerEvent<HTMLButtonElement>) => {
                        beginResize(id, size, e);
                      }}
                      onResizeConfirm={finishResize}
                      size={renderSize}
                      height={renderHeight ?? undefined}
                      isResizing={resizingWidgetId === id}
                    >
                      <MemoizedWidgetBody id={id} data={data} hours={hours} />
                    </WidgetCard>
                  </div>
                  {previewIsAfter && placeholder}
                </div>
              );
            })}
            {dragWidgetId && !dragWidgetId.startsWith("kpi-") && dragPreview && dropTarget?.id === "__end__" && !dropTarget.placement && (
              <WidgetDropPlaceholder
                size={dragPreview.size}
                height={dragPreview.height}
                target="__end__"
                side="bottom"
                title="open space"
                placement={dropTarget.placement}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}
