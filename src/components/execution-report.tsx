import { useMemo, useState, type MouseEvent } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { buildExecutionReport, executionHeat, executionReportCsv, executionReportKpis, executionReportTotals, executionColumnTotal, executionStartedAt, formatExecutionDateTime, heatColor } from "@/lib/execution-report";
import type { ReportResult } from "@/lib/execution-report";
import { toast } from "sonner";

export function ExecutionReport({ runId, results, rounds, finished, runStartedAt, stage }: {
  runId: number; results: ReportResult[]; rounds: number | null; finished: boolean; runStartedAt: Date | string; stage?: string;
}) {
  const report = useMemo(() => buildExecutionReport(results, rounds), [results, rounds]);
  const heat = useMemo(() => report.columns.map((number) => executionHeat(report.rows, number)), [report]);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [includeWaterfall, setIncludeWaterfall] = useState(true);
  const hasStages = report.rows.some((row) => row.stage);
  const download = (blob: Blob, extension: string) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `execution-${runId}${stage ? `-${stage.replace(/[^\w-]+/g, "_")}` : ""}-report.${extension}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const exportCsv = () => download(new Blob(["\uFEFF", executionReportCsv(report)], { type: "text/csv;charset=utf-8" }), "csv");
  const exportHtml = async () => {
    const { executionReportHtml } = await import("@/lib/execution-report-html");
    download(new Blob([executionReportHtml(report, runStartedAt, results, `Execution ${runId}${stage ? ` · ${stage}` : ""} report`, includeWaterfall)], { type: "text/html;charset=utf-8" }), "html");
  };
  const exportExcel = async () => {
    setExportingExcel(true);
    try {
      const { executionReportExcel } = await import("@/lib/execution-report-excel");
      const buffer = await executionReportExcel(report, runStartedAt, results, includeWaterfall);
      download(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "xlsx");
    } catch {
      toast.error("Excel export failed. Please try again.");
    } finally {
      setExportingExcel(false);
    }
  };
  // Click a body/footer cell to copy it; timing cells copy just the number.
  const copyCell = (event: MouseEvent<HTMLTableElement>) => {
    const cell = (event.target as HTMLElement).closest<HTMLElement>("td, th[scope=row]");
    if (!cell) return;
    const text = (cell.querySelector<HTMLElement>(".font-mono") ?? cell).innerText.trim();
    navigator.clipboard.writeText(text).then(() => toast.success(`Copied ${text}`), () => toast.error("Copy failed"));
  };
  return <div className="flex min-h-0 flex-1 flex-col gap-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-xs text-zinc-300">Times in seconds. Highlighted KPIs summarize each user/API across its executions.</p>
      <div className="flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-1.5 text-xs text-zinc-300" title="Applies to the Excel and HTML exports">
        <Checkbox checked={includeWaterfall} onCheckedChange={(checked) => setIncludeWaterfall(checked === true)} />
        Include waterfall
      </label>
      <Button size="sm" variant="outline" onClick={exportCsv} disabled={!finished || report.rows.length === 0}>
        <Download className="mr-2 h-4 w-4" /> Export CSV
      </Button>
      <Button size="sm" variant="outline" onClick={exportExcel} disabled={!finished || report.rows.length === 0 || exportingExcel}>
        <Download className="mr-2 h-4 w-4" /> {exportingExcel ? "Exporting…" : "Export Excel"}
      </Button>
      <Button size="sm" variant="outline" onClick={exportHtml} disabled={!finished || results.length === 0}>
        <Download className="mr-2 h-4 w-4" /> Export HTML
      </Button>
      </div>
    </div>
    {report.rows.length === 0 ? <p className="py-6 text-sm text-zinc-400">
      {results.length > 0 ? "User attribution is unavailable for older runs. Call details are still available." : "Results will appear as APIs finish."}
    </p> : <div className="min-h-0 flex-1 overflow-auto rounded-md border border-zinc-800">
      <table onClick={copyCell} title="Click a cell to copy its value" className="w-full border-collapse text-left text-xs tabular-nums [&_td]:cursor-copy [&_th[scope=row]]:cursor-copy">
        <caption className="sr-only">API execution times by user and execution number</caption>
        <thead className="sticky top-0 bg-zinc-950 text-zinc-300"><tr className="divide-x divide-zinc-800">
          <th scope="col" className="px-3 py-3">User</th>
          {hasStages && <th scope="col" className="px-3 py-3">Stage</th>}
          <th scope="col" className="px-3 py-3">API</th>
          {report.columns.map((number) => <th scope="col" key={number} className="whitespace-nowrap px-3 py-3 text-right">Execution {number} (s)</th>)}
          {report.columns.map((number) => <th scope="col" key={`status-${number}`} className="whitespace-nowrap px-3 py-3">Status {number}</th>)}
          {["Total Time", "Min", "Avg", "Max"].map((label) => <th scope="col" key={label} className="whitespace-nowrap bg-sky-100 px-3 py-3 text-right text-sky-950 dark:bg-sky-950 dark:text-sky-100">{label} (s)</th>)}
          {report.columns.map((number) => <th scope="col" key={`started-${number}`} className="whitespace-nowrap px-3 py-3">Started {number}</th>)}
        </tr></thead>
        <tbody>{report.rows.map((row) => <tr key={row.key} className="divide-x divide-zinc-800 border-t border-zinc-800 hover:bg-zinc-800/50">
          <th scope="row" className="whitespace-nowrap px-3 py-3 font-medium text-zinc-200">
            User {row.userIndex}
            {row.userName !== `User ${row.userIndex}` && <span className="mt-1 block font-normal text-zinc-400">{row.userName}</span>}
          </th>
          {hasStages && <td className="whitespace-nowrap px-3 py-3 text-zinc-300">{row.stage || "—"}</td>}
          <td className="min-w-40 px-3 py-3 text-zinc-200"><span className="mr-2 text-zinc-400">{row.method}</span>{row.api}</td>
          {report.columns.map((number, index) => {
            const result = row.executions.get(number);
            const level = result ? heat[index](result.latencyMs) : null;
            return <td key={number} className="whitespace-nowrap px-3 py-3 text-right" style={level == null ? undefined : { backgroundColor: `#${heatColor(level)}`, color: "#18181b" }}>
              {result ? <span className="font-mono">{(result.latencyMs / 1000).toFixed(3)}</span> : <span className="text-zinc-400">{finished ? "Not recorded" : "Pending"}</span>}
            </td>;
          })}
          {report.columns.map((number) => {
            const result = row.executions.get(number);
            const failed = result != null && (result.error != null || result.statusCode == null || result.statusCode >= 400);
            return <td key={`status-${number}`} className={`whitespace-nowrap px-3 py-3 ${failed ? "text-red-300" : "text-emerald-700 dark:text-emerald-300"}`} title={result?.error ?? undefined}>
              {result ? `${result.statusCode ?? "Error"}${result.error && result.statusCode != null ? " · Error" : ""}` : ""}
            </td>;
          })}
          {executionReportKpis(row).map(({ label, seconds }) => <td key={label} className="whitespace-nowrap bg-sky-100 px-3 py-3 text-right font-mono font-semibold text-sky-950 dark:bg-sky-950 dark:text-sky-100">{seconds == null ? "—" : seconds.toFixed(3)}</td>)}
          {report.columns.map((number) => {
            const result = row.executions.get(number);
            const started = result && executionStartedAt(result);
            return <td key={`started-${number}`} className="whitespace-nowrap px-3 py-3 text-xs text-zinc-400">{started ? formatExecutionDateTime(started) : ""}</td>;
          })}
        </tr>)}</tbody>
        <tfoot className="sticky bottom-0 bg-zinc-950"><tr className="divide-x divide-zinc-800 border-t-2 border-zinc-700">
          <th scope="row" colSpan={hasStages ? 3 : 2} className="whitespace-nowrap px-3 py-3 font-semibold text-zinc-200">All users &amp; APIs</th>
          {report.columns.map((number) => {
            const seconds = executionColumnTotal(report.rows, number);
            return <td key={number} className="whitespace-nowrap px-3 py-3 text-right font-mono font-semibold text-zinc-200">{seconds == null ? "—" : seconds.toFixed(3)}</td>;
          })}
          {report.columns.map((number) => <td key={`status-${number}`} />)}
          {executionReportTotals(report.rows).map(({ label, seconds }) => <td key={label} className="whitespace-nowrap bg-sky-200 px-3 py-3 text-right font-mono font-bold text-sky-950 dark:bg-sky-900 dark:text-sky-50">{seconds == null ? "—" : seconds.toFixed(3)}</td>)}
          {report.columns.map((number) => <td key={`started-${number}`} />)}
        </tr></tfoot>
      </table>
    </div>}
  </div>;
}
