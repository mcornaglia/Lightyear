import type { ReportResult } from "./execution-report";

export type TimingStats = { count: number; failed: number; avgMs: number; minMs: number; maxMs: number; p95Ms: number };
export type Delta = { ms: number; pct: number | null; verdict: "better" | "worse" | "same" };

// A change only counts when it exceeds both thresholds, so noise on fast calls is ignored.
export const SAME_PCT = 5;
export const SAME_MS = 10;

const isFailure = (result: ReportResult) => result.statusCode == null || result.statusCode >= 400;

export function timingStats(results: readonly ReportResult[]): TimingStats | null {
  if (results.length === 0) return null;
  const sorted = results.map((r) => r.latencyMs).sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);
  return {
    count: sorted.length, failed: results.filter(isFailure).length, avgMs: sum / sorted.length,
    minMs: sorted[0], maxMs: sorted[sorted.length - 1], p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1],
  };
}

/** Positive `ms` means `current` is slower than `base`. */
export function timingDelta(base: number, current: number): Delta {
  const ms = current - base;
  const pct = base > 0 ? ms / base * 100 : null;
  const significant = Math.abs(ms) >= SAME_MS && (pct == null || Math.abs(pct) >= SAME_PCT);
  return { ms, pct, verdict: !significant ? "same" : ms > 0 ? "worse" : "better" };
}

export type ComparisonRow = {
  key: string; stage: string; api: string; method: string; url: string;
  base: TimingStats | null; current: TimingStats | null;
  avg: Delta | null; p95: Delta | null; max: Delta | null;
};

/** APIs are matched across runs by stage, method, URL and name, aggregated over all users and executions. */
export function compareRuns(base: readonly ReportResult[], current: readonly ReportResult[]) {
  const groups = new Map<string, { stage: string; api: string; method: string; url: string; base: ReportResult[]; current: ReportResult[] }>();
  const add = (results: readonly ReportResult[], side: "base" | "current") => {
    for (const result of results) {
      const stage = result.stageName ?? "";
      const key = JSON.stringify([stage, result.method, result.url, result.requestName]);
      let group = groups.get(key);
      if (!group) {
        group = { stage, api: result.requestName, method: result.method, url: result.url, base: [], current: [] };
        groups.set(key, group);
      }
      group[side].push(result);
    }
  };
  add(base, "base");
  add(current, "current");

  const rows: ComparisonRow[] = [...groups].map(([key, group]) => {
    const b = timingStats(group.base);
    const c = timingStats(group.current);
    return { key, stage: group.stage, api: group.api, method: group.method, url: group.url, base: b, current: c,
      avg: b && c ? timingDelta(b.avgMs, c.avgMs) : null, p95: b && c ? timingDelta(b.p95Ms, c.p95Ms) : null,
      max: b && c ? timingDelta(b.maxMs, c.maxMs) : null };
  });
  // Biggest regressions first; APIs present in only one run go last.
  rows.sort((a, b) => (a.avg == null ? 1 : 0) - (b.avg == null ? 1 : 0) || (b.avg?.ms ?? 0) - (a.avg?.ms ?? 0));

  const b = timingStats(base);
  const c = timingStats(current);
  const matched = rows.filter((row) => row.avg);
  return {
    rows,
    overall: { base: b, current: c, avg: b && c ? timingDelta(b.avgMs, c.avgMs) : null, p95: b && c ? timingDelta(b.p95Ms, c.p95Ms) : null,
      max: b && c ? timingDelta(b.maxMs, c.maxMs) : null },
    counts: {
      worse: matched.filter((row) => row.avg!.verdict === "worse").length,
      better: matched.filter((row) => row.avg!.verdict === "better").length,
      same: matched.filter((row) => row.avg!.verdict === "same").length,
      added: rows.filter((row) => !row.base).length,
      removed: rows.filter((row) => !row.current).length,
    },
  };
}

export type Comparison = ReturnType<typeof compareRuns>;
export type ComparedRun = { id: number; label: string | null; startedAt: Date | string; durationMs: number | null };
export type ComparisonCell = string | number | null;
type ColumnKind = "text" | "int" | "sec" | "dsec" | "pct";

const RESULT_LABEL = { better: "Faster", worse: "Slower", same: "Unchanged" } as const;

export const comparisonResult = (row: Pick<ComparisonRow, "base" | "current" | "avg">) =>
  !row.base ? "Only in current" : !row.current ? "Only in baseline" : RESULT_LABEL[row.avg!.verdict];

export const COMPARISON_COLUMNS: { name: string; kind: ColumnKind }[] = [
  { name: "Stage", kind: "text" }, { name: "API", kind: "text" }, { name: "Method", kind: "text" }, { name: "URL", kind: "text" },
  { name: "Baseline calls", kind: "int" }, { name: "Current calls", kind: "int" },
  { name: "Baseline avg (s)", kind: "sec" }, { name: "Current avg (s)", kind: "sec" }, { name: "Avg change (s)", kind: "dsec" }, { name: "Avg change (%)", kind: "pct" },
  { name: "Baseline P95 (s)", kind: "sec" }, { name: "Current P95 (s)", kind: "sec" }, { name: "P95 change (s)", kind: "dsec" },
  { name: "Baseline max (s)", kind: "sec" }, { name: "Current max (s)", kind: "sec" }, { name: "Max change (s)", kind: "dsec" },
  { name: "Baseline failed", kind: "int" }, { name: "Current failed", kind: "int" }, { name: "Result", kind: "text" },
];

export const formatComparisonCell = (value: ComparisonCell, kind: ColumnKind) =>
  value == null ? "" : typeof value === "string" ? value
    : kind === "int" ? String(value) : kind === "pct" ? value.toFixed(1) : value.toFixed(3);

/** Flat rows (seconds, not milliseconds) shared by the CSV and Excel exports; the last row totals all APIs. */
export function comparisonTable(comparison: Comparison): ComparisonCell[][] {
  const seconds = (ms: number | null | undefined) => ms == null ? null : ms / 1000;
  const record = (stage: string, api: string, method: string, url: string, b: TimingStats | null, c: TimingStats | null,
    avg: Delta | null, p95: Delta | null, max: Delta | null, result: string): ComparisonCell[] => [
    stage, api, method, url, b?.count ?? null, c?.count ?? null,
    seconds(b?.avgMs), seconds(c?.avgMs), seconds(avg?.ms), avg?.pct ?? null,
    seconds(b?.p95Ms), seconds(c?.p95Ms), seconds(p95?.ms), seconds(b?.maxMs), seconds(c?.maxMs), seconds(max?.ms),
    b?.failed ?? null, c?.failed ?? null, result,
  ];
  const { overall } = comparison;
  return [
    ...comparison.rows.map((row) => record(row.stage, row.api, row.method, row.url, row.base, row.current, row.avg, row.p95, row.max, comparisonResult(row))),
    record("", "All APIs", "", "", overall.base, overall.current, overall.avg, overall.p95, overall.max, overall.avg ? RESULT_LABEL[overall.avg.verdict] : ""),
  ];
}

export function comparisonCsv(comparison: Comparison): string {
  // A leading quote stops spreadsheets from evaluating text as a formula.
  const text = (value: string) => `"${(/^[=+\-@\t\r\n]/.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;
  const lines = comparisonTable(comparison).map((row) => row.map((value, index) =>
    typeof value === "string" ? text(value) : formatComparisonCell(value, COMPARISON_COLUMNS[index].kind)).join(","));
  return [COMPARISON_COLUMNS.map((column) => text(column.name)).join(","), ...lines].join("\r\n");
}
