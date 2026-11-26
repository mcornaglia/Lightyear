import { useMemo, useState } from "react";
import { ArrowLeftRight, Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/providers/trpc";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { compareRuns, comparisonCsv, SAME_MS, SAME_PCT, timingDelta, type ComparedRun, type Delta, type TimingStats } from "@/lib/execution-compare";
import { formatMs } from "@/lib/format";

const TONE = { better: "text-emerald-400", worse: "text-red-400", same: "text-zinc-500" } as const;
const when = (value: Date | string) => new Date(value).toLocaleString();

function DeltaText({ delta }: { delta: Delta | null }) {
  if (!delta) return <span className="text-zinc-600">–</span>;
  const sign = delta.ms > 0 ? "+" : delta.ms < 0 ? "−" : "";
  return <span className={`font-mono ${TONE[delta.verdict]}`}>
    {sign}{formatMs(Math.abs(delta.ms))}{delta.pct != null && ` (${sign}${Math.abs(delta.pct).toFixed(1)}%)`}
  </span>;
}

function Metric({ label, base, current, delta, format = formatMs }: {
  label: string; base: number | null; current: number | null; delta: Delta | null; format?: (value: number) => string;
}) {
  return <div className="rounded-md border border-zinc-800 bg-zinc-950 p-3">
    <div className="text-[11px] uppercase tracking-wide text-zinc-500">{label}</div>
    <div className="mt-1 font-mono text-sm text-zinc-300">
      {base == null ? "–" : format(base)} <span className="text-zinc-600">→</span> {current == null ? "–" : format(current)}
    </div>
    <div className="text-xs"><DeltaText delta={delta} /></div>
  </div>;
}

const statCell = (stats: TimingStats | null, pick: (s: TimingStats) => number) => stats ? formatMs(pick(stats)) : "–";

/** Timing comparison of two finished runs; the earlier one is the baseline unless swapped. */
export function RunComparisonDialog({ runIds, onClose }: { runIds: [number, number] | null; onClose: () => void }) {
  const first = trpc.runs.get.useQuery({ runId: runIds?.[0] ?? 0 }, { enabled: runIds != null });
  const second = trpc.runs.get.useQuery({ runId: runIds?.[1] ?? 0 }, { enabled: runIds != null });
  const [swapped, setSwapped] = useState(false);
  const [filter, setFilter] = useState<"all" | "worse" | "better">("all");

  const runs = useMemo(() => {
    if (!first.data || !second.data) return null;
    const ordered = [first.data, second.data].sort((a, b) => new Date(a.run.startedAt).getTime() - new Date(b.run.startedAt).getTime());
    return swapped ? [ordered[1], ordered[0]] : ordered;
  }, [first.data, second.data, swapped]);
  const comparison = useMemo(() => runs && compareRuns(runs[0].results, runs[1].results), [runs]);
  const duration = (run: { startedAt: Date | string; finishedAt: Date | string | null }) =>
    run.finishedAt ? new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime() : null;

  const [base, current] = runs ?? [];
  const baseDuration = base && duration(base.run);
  const currentDuration = current && duration(current.run);
  const compared = (run: NonNullable<typeof base>["run"]): ComparedRun =>
    ({ id: run.id, label: run.label, startedAt: run.startedAt, durationMs: duration(run) });
  const download = (blob: Blob, extension: string) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `execution-compare-${base!.run.id}-vs-${current!.run.id}.${extension}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const [exporting, setExporting] = useState(false);
  const exportAs = async (format: "csv" | "xlsx" | "html") => {
    if (!base || !current || !comparison) return;
    setExporting(true);
    try {
      const title = `Execution ${base.run.id} vs ${current.run.id} comparison`;
      if (format === "csv") download(new Blob(["\uFEFF", comparisonCsv(comparison)], { type: "text/csv;charset=utf-8" }), "csv");
      else if (format === "html") {
        const { comparisonHtml } = await import("@/lib/execution-compare-html");
        download(new Blob([comparisonHtml(comparison, compared(base.run), compared(current.run), title)], { type: "text/html;charset=utf-8" }), "html");
      } else {
        const { comparisonExcel } = await import("@/lib/execution-compare-excel");
        download(new Blob([await comparisonExcel(comparison, compared(base.run), compared(current.run))], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "xlsx");
      }
    } catch {
      toast.error("Export failed. Please try again.");
    } finally {
      setExporting(false);
    }
  };
  const settings = (run: NonNullable<typeof base>["run"]) => `${run.testType}|${run.userCount}|${run.rounds}`;
  const rows = comparison?.rows.filter((row) => filter === "all" || row.avg?.verdict === filter) ?? [];
  const showStage = comparison?.rows.some((row) => row.stage) ?? false;

  return <Dialog open={runIds != null} onOpenChange={(open) => { if (!open) { onClose(); setSwapped(false); setFilter("all"); } }}>
    <DialogContent className="flex max-h-[calc(100vh-2rem)] w-[calc(100vw-2rem)] max-w-none flex-col gap-3 border-zinc-800 bg-zinc-900 sm:max-w-5xl">
      <DialogHeader className="pr-8">
        <DialogTitle>Compare executions</DialogTitle>
        <DialogDescription className="text-xs">Differences in timing between two runs. Green is faster, red is slower than the baseline.</DialogDescription>
      </DialogHeader>
      {!base || !current || !comparison ? (
        <div className="flex items-center gap-2 py-6 text-sm text-zinc-500">
          {first.error || second.error ? "Could not load the runs." : <><Loader2 className="h-4 w-4 animate-spin" /> Loading…</>}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="rounded border border-zinc-700 px-2 py-1 text-zinc-300">Baseline · #{base.run.id}{base.run.label && ` · ${base.run.label}`} · {when(base.run.startedAt)}</span>
            <Button size="sm" variant="ghost" className="h-7 px-2" title="Swap baseline and current" aria-label="Swap baseline and current" onClick={() => setSwapped(!swapped)}>
              <ArrowLeftRight className="h-3.5 w-3.5" />
            </Button>
            <span className="rounded border border-zinc-700 px-2 py-1 text-zinc-300">Current · #{current.run.id}{current.run.label && ` · ${current.run.label}`} · {when(current.run.startedAt)}</span>
            <span className="ml-auto flex gap-1.5">
              {([["csv", "CSV"], ["xlsx", "Excel"], ["html", "HTML"]] as const).map(([format, name]) => (
                <Button key={format} size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={exporting} onClick={() => exportAs(format)}>
                  <Download className="mr-1 h-3.5 w-3.5" /> {name}
                </Button>
              ))}
            </span>
          </div>
          {settings(base.run) !== settings(current.run) && (
            <p className="text-xs text-amber-400">These runs used different settings (type, users or executions); timings may not be directly comparable.</p>
          )}
          <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
            <Metric label="Avg latency" base={comparison.overall.base?.avgMs ?? null} current={comparison.overall.current?.avgMs ?? null} delta={comparison.overall.avg} />
            <Metric label="P95 latency" base={comparison.overall.base?.p95Ms ?? null} current={comparison.overall.current?.p95Ms ?? null} delta={comparison.overall.p95} />
            <Metric label="Max latency" base={comparison.overall.base?.maxMs ?? null} current={comparison.overall.current?.maxMs ?? null} delta={comparison.overall.max} />
            <Metric label="Run duration" base={baseDuration} current={currentDuration}
              delta={baseDuration != null && currentDuration != null ? timingDelta(baseDuration, currentDuration) : null} />
            <Metric label="Failed calls" format={String} base={comparison.overall.base?.failed ?? null} current={comparison.overall.current?.failed ?? null}
              delta={null} />
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-red-400">{comparison.counts.worse} slower</span>
            <span className="text-emerald-400">{comparison.counts.better} faster</span>
            <span className="text-zinc-500">{comparison.counts.same} unchanged</span>
            {comparison.counts.added > 0 && <span className="text-sky-400">{comparison.counts.added} only in current</span>}
            {comparison.counts.removed > 0 && <span className="text-sky-400">{comparison.counts.removed} only in baseline</span>}
            <span className="ml-auto flex gap-1.5" role="group" aria-label="Filter APIs">
              {(["all", "worse", "better"] as const).map((value) => (
                <Button key={value} size="sm" variant={filter === value ? "secondary" : "outline"} aria-pressed={filter === value} className="h-7 px-2 text-xs" onClick={() => setFilter(value)}>
                  {value === "all" ? "All" : value === "worse" ? "Slower" : "Faster"}
                </Button>
              ))}
            </span>
          </div>
          <div className="min-h-0 flex-1 overflow-auto rounded-md border border-zinc-800">
            <table className="w-full border-collapse text-xs">
              <thead className="sticky top-0 bg-zinc-900 text-left text-zinc-400">
                <tr>
                  {showStage && <th className="px-3 py-2 font-medium">Stage</th>}
                  <th className="px-3 py-2 font-medium">API</th>
                  <th className="px-3 py-2 text-right font-medium">Baseline avg</th>
                  <th className="px-3 py-2 text-right font-medium">Current avg</th>
                  <th className="px-3 py-2 text-right font-medium">Change</th>
                  <th className="px-3 py-2 text-right font-medium">P95 change</th>
                  <th className="px-3 py-2 text-right font-medium">Max change</th>
                  <th className="px-3 py-2 text-right font-medium">Failed</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && <tr><td colSpan={8} className="px-3 py-6 text-center text-zinc-600">No APIs match.</td></tr>}
                {rows.map((row) => (
                  <tr key={row.key} className="border-t border-zinc-800 hover:bg-zinc-800/40">
                    {showStage && <td className="px-3 py-1.5 text-zinc-500">{row.stage}</td>}
                    <td className="px-3 py-1.5" title={row.url}>
                      <span className="mr-2 font-mono text-[10px] text-zinc-500">{row.method}</span>{row.api}
                      {(!row.base || !row.current) && <span className="ml-2 text-[10px] text-sky-400">{row.base ? "only in baseline" : "only in current"}</span>}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono text-zinc-400">{statCell(row.base, (s) => s.avgMs)}</td>
                    <td className="px-3 py-1.5 text-right font-mono text-zinc-300">{statCell(row.current, (s) => s.avgMs)}</td>
                    <td className="px-3 py-1.5 text-right"><DeltaText delta={row.avg} /></td>
                    <td className="px-3 py-1.5 text-right"><DeltaText delta={row.p95} /></td>
                    <td className="px-3 py-1.5 text-right"><DeltaText delta={row.max} /></td>
                    <td className="px-3 py-1.5 text-right font-mono text-zinc-400">
                      {row.base?.failed ?? "–"} → <span className={row.current && row.current.failed > (row.base?.failed ?? 0) ? "text-red-400" : ""}>{row.current?.failed ?? "–"}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-zinc-500">Timings aggregate all users and executions of each API, matched by stage, method, URL and name. Changes under {SAME_PCT}% or {SAME_MS} ms count as unchanged.</p>
        </>
      )}
    </DialogContent>
  </Dialog>;
}
