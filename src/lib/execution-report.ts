export type ReportResult = {
  id: number;
  userIndex: number | null;
  userName: string | null;
  execListItemId: number | null;
  requestId: number | null;
  instanceId: number | null;
  requestName: string;
  method: string;
  url: string;
  executionNumber: number | null;
  stageName?: string | null;
  latencyMs: number;
  statusCode: number | null;
  error: string | null;
  startedAt?: Date | string | null;
  finishedAt?: Date | string | null;
  createdAt?: Date | string | null;
};

export function buildExecutionReport(results: ReportResult[], rounds: number | null) {
  const rows = new Map<string, {
    key: string; userIndex: number; userName: string; stage: string; api: string;
    method: string; url: string; executions: Map<number, ReportResult>;
  }>();
  let executionCount = rounds ?? 1;
  for (const result of results) {
    // Old runs do not contain user attribution. Never infer it from finish order.
    if (result.userIndex == null || result.executionNumber == null) continue;
    const key = JSON.stringify([result.userIndex, result.stageName ?? "", result.execListItemId ??
      [result.requestId, result.instanceId, result.requestName, result.url]]);
    let row = rows.get(key);
    if (!row) {
      row = { key, userIndex: result.userIndex, userName: result.userName ?? `User ${result.userIndex}`, stage: result.stageName ?? "",
        api: result.requestName, method: result.method, url: result.url, executions: new Map() };
      rows.set(key, row);
    }
    row.executions.set(result.executionNumber, result);
    executionCount = Math.max(executionCount, result.executionNumber);
  }
  return { rows: [...rows.values()].sort((a, b) => a.userIndex - b.userIndex),
    columns: Array.from({ length: executionCount }, (_, index) => index + 1) };
}

export function executionReportCsv(report: ReturnType<typeof buildExecutionReport>): string {
  const textCell = (value: string) => {
    const safe = /^[=+\-@\t\r\n]/.test(value) ? `'${value}` : value;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  const header = ["Profile", "Stage", "API", "Method", "URL",
    ...report.columns.flatMap((number) => [`Execution ${number} (seconds)`, `Execution ${number} status`, `Execution ${number} error`, `Execution ${number} started at`]),
    "Total Time (seconds)", "Min (seconds)", "Avg (seconds)", "Max (seconds)"];
  const lines = report.rows.map((row) => [textCell(row.userName), textCell(row.stage),
    textCell(row.api), textCell(row.method), textCell(row.url),
    ...report.columns.flatMap((number) => {
      const result = row.executions.get(number);
      const started = result && executionStartedAt(result);
      return result ? [(result.latencyMs / 1000).toFixed(3),
        textCell(result.statusCode == null ? "Error" : String(result.statusCode)), textCell(result.error ?? ""),
        started ? textCell(formatExecutionDateTime(started)) : ""] : ["", "", "", ""];
    }),
    ...executionReportKpis(row).map(({ seconds }) => seconds == null ? "" : seconds.toFixed(3)),
  ].join(","));
  return [header.map(textCell).join(","), ...lines].join("\r\n");
}

/** Aggregate only recorded timings; statuses and missing executions do not count. */
export function executionReportKpis(row: { executions: ReadonlyMap<number, ReportResult> }) {
  let count = 0;
  let totalMs = 0;
  let minMs = Infinity;
  let maxMs = -Infinity;
  for (const result of row.executions.values()) {
      count++;
      totalMs += result.latencyMs;
      minMs = Math.min(minMs, result.latencyMs);
      maxMs = Math.max(maxMs, result.latencyMs);
  }
  return [
    { label: "Total Time", seconds: count ? totalMs / 1000 : null },
    { label: "Min", seconds: count ? minMs / 1000 : null },
    { label: "Avg", seconds: count ? totalMs / count / 1000 : null },
    { label: "Max", seconds: count ? maxMs / 1000 : null },
  ];
}

/** Footer sum of one Execution N column across all rows; null when nothing recorded. */
export function executionColumnTotal(rows: readonly { executions: ReadonlyMap<number, ReportResult> }[], number: number) {
  const latencies = rows.flatMap((row) => row.executions.get(number)?.latencyMs ?? []);
  return latencies.length ? latencies.reduce((a, b) => a + b, 0) / 1000 : null;
}

/** Footer KPIs: sum of totals, min of mins, average of row averages, max of maxes. */
export function executionReportTotals(rows: readonly { executions: ReadonlyMap<number, ReportResult> }[]) {
  const kpis = rows.map((row) => executionReportKpis(row).map(({ seconds }) => seconds))
    .filter(([total]) => total != null) as number[][];
  const column = (index: number) => kpis.map((values) => values[index]);
  const count = kpis.length;
  return [
    { label: "Total Time", seconds: count ? column(0).reduce((a, b) => a + b, 0) : null },
    { label: "Min", seconds: count ? Math.min(...column(1)) : null },
    { label: "Avg", seconds: count ? column(2).reduce((a, b) => a + b, 0) / count : null },
    { label: "Max", seconds: count ? Math.max(...column(3)) : null },
  ];
}

/** Within one Execution N column: where a latency falls between the fastest (0) and slowest (1) call; null when there is nothing to compare. */
export function executionHeat(rows: readonly { executions: ReadonlyMap<number, ReportResult> }[], number: number) {
  const latencies = rows.flatMap((row) => row.executions.get(number)?.latencyMs ?? []);
  const min = Math.min(...latencies);
  const max = Math.max(...latencies);
  return (latencyMs: number): number | null => (latencies.length < 2 || max === min ? null : (latencyMs - min) / (max - min));
}

/** Heat 0..1 as an RRGGBB color: pale yellow for the fastest, strong red for the slowest. */
export function heatColor(level: number): string {
  const from = [254, 243, 199];
  const to = [220, 38, 38];
  return from.map((channel, i) => Math.round(channel + (to[i] - channel) * level).toString(16).padStart(2, "0")).join("");
}

/** Recorded start, or completion minus duration for older results. */
export function executionStartedAt(result: ReportResult): Date | null {
  if (result.startedAt != null) return new Date(result.startedAt);
  const done = result.finishedAt ?? result.createdAt;
  return done == null ? null : new Date(new Date(done).getTime() - result.latencyMs);
}

export function formatExecutionDateTime(date: Date): string {
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}.${p(date.getMilliseconds(), 3)}`;
}

/** Stages in run order; results without a stage (older runs) are not grouped. */
export function resultStages(results: readonly ReportResult[]): string[] {
  return [...new Set(results.flatMap((result) => result.stageName ? [result.stageName] : []))];
}

/** One stage's results, numbered 1..n per user/API within that stage. */
export function stageResults<T extends ReportResult>(results: readonly T[], stage: string): T[] {
  const counts = new Map<string, number>();
  return results.filter((result) => result.stageName === stage)
    .sort((a, b) => (a.executionNumber ?? 0) - (b.executionNumber ?? 0) || a.id - b.id)
    .map((result) => {
      if (result.executionNumber == null) return result;
      const key = `${result.userIndex}:${result.execListItemId ?? result.requestName}`;
      const executionNumber = (counts.get(key) ?? 0) + 1;
      counts.set(key, executionNumber);
      return { ...result, executionNumber };
    })
    .sort((a, b) => a.id - b.id);
}
