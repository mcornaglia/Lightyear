import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { buildExecutionWaterfall, groupWaterfallByUser, waterfallColor } from "@/lib/execution-waterfall";
import type { ReportResult } from "@/lib/execution-report";

const PAGE_SIZE = 100;
export function ExecutionWaterfall({ results, runStartedAt }: { results: ReportResult[]; runStartedAt: Date | string }) {
  const waterfall = useMemo(() => buildExecutionWaterfall(results, runStartedAt), [results, runStartedAt]);
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(0);
  const [groupByUser, setGroupByUser] = useState(false);
  const filtered = useMemo(() => waterfall.bars.filter((bar) =>
    `${bar.profile} ${bar.stage} ${bar.requestName} ${bar.method} ${bar.executionNumber ?? ""}`.toLowerCase().includes(filter.toLowerCase())), [waterfall, filter]);
  const rows = useMemo(() => groupByUser ? groupWaterfallByUser(filtered) : filtered.map((bar) => ({
    key: `call:${bar.id}`, profile: bar.profile, userIndex: bar.userIndex, bars: [bar], durationMs: bar.durationMs,
  })), [filtered, groupByUser]);
  useEffect(() => setPage(0), [filter, groupByUser]);
  const maxPage = Math.max(0, Math.ceil(rows.length / PAGE_SIZE) - 1);
  const currentPage = Math.min(page, maxPage);
  const visibleRows = rows.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const scale = Math.max(waterfall.totalMs, 1);
  return <div className="flex min-h-0 flex-1 flex-col gap-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-xs text-zinc-300">Time from run start. Each bar is one API execution; overlapping bars ran together.</p>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex cursor-pointer items-center gap-2 whitespace-nowrap text-xs text-zinc-300"><Checkbox checked={groupByUser} onCheckedChange={(checked) => setGroupByUser(checked === true)} />Group by user</label>
        <Input aria-label="Filter waterfall by profile, API, method or execution" placeholder="Filter profile or API…" value={filter} onChange={(event) => setFilter(event.target.value)} className="h-8 w-64 max-w-full bg-zinc-950 text-xs" />
      </div>
    </div>
    <p className="text-xs text-zinc-400">Green: 2xx · Orange: 4xx · Red: 5xx / errors · Grey: other statuses</p>
    {waterfall.estimated && <p className="text-xs text-amber-400">Older calls have estimated start times, reconstructed from their completion time and duration.</p>}
    {waterfall.omitted > 0 && <p className="text-xs text-zinc-400">{waterfall.omitted} calls have no timing information and cannot be plotted.</p>}
    {groupByUser && <p className="text-xs text-zinc-400">Each row contains all matching calls for one user. Hover a bar for the API and execution number. Total time sums that user's call durations.</p>}
    {visibleRows.length === 0 ? <p className="py-6 text-sm text-zinc-400">{filter ? "No calls match this filter." : "Calls will appear as their results are recorded."}</p> :
      <div className="min-h-0 flex-1 overflow-auto rounded-md border border-zinc-800">
        <table className="w-full min-w-[760px] border-collapse text-left text-xs tabular-nums">
          <caption className="sr-only">API execution waterfall with start offsets and durations</caption>
          <thead className="sticky top-0 z-10 bg-zinc-950 text-zinc-300"><tr>
            <th scope="col" className="w-80 px-3 py-3">{groupByUser ? "Profile / Calls" : "Profile / Stage / API / Execution"}</th>
            <th scope="col" className="min-w-80 px-3 py-3"><div className="flex justify-between font-mono">
              {[0, 1, 2, 3, 4].map((tick) => <span key={tick}>{(scale * tick / 4 / 1000).toFixed(3)} s</span>)}
            </div></th>
            <th scope="col" className="px-3 py-3 text-right">{groupByUser ? "Total time" : "Duration"}</th>
          </tr></thead>
          <tbody>{visibleRows.map((row) => { const bar = row.bars[0]; return <tr key={row.key} className="border-t border-zinc-800 hover:bg-zinc-800/50">
            {groupByUser ? <th scope="row" className="px-3 py-1 font-normal text-zinc-200"><div className="max-w-80 truncate" title={`${row.profile} · ${row.bars.length} calls`}>{row.profile}<span className="text-zinc-400"> · {row.bars.length} calls</span></div></th> :
            <th scope="row" className="px-3 py-1 font-normal text-zinc-200"><div className="max-w-80 truncate" title={`${bar.profile}${bar.stage ? ` · ${bar.stage}` : ""} · ${bar.method} ${bar.requestName} · Execution ${bar.executionNumber ?? "—"}`}><span className="text-zinc-400">{bar.profile} · </span>{bar.stage && <span className="text-sky-300">{bar.stage} · </span>}<span className="text-zinc-400">{bar.method} </span>{bar.requestName}<span className="text-zinc-400"> · Execution {bar.executionNumber ?? "—"}</span></div></th>
            }
            <td className="px-3 py-1"><div className="relative h-4">
              {[0, 25, 50, 75, 100].map((tick) => <span key={tick} className="absolute inset-y-0 border-l border-zinc-700/40" style={{ left: `${tick}%` }} />)}
              {row.bars.map((call) => <Tooltip key={call.id}>
                <TooltipTrigger asChild>
                  <button type="button" aria-label={`${call.profile}, ${call.requestName}, execution ${call.executionNumber ?? "unknown"}: starts at ${(call.offsetMs / 1000).toFixed(3)} seconds, lasts ${(call.durationMs / 1000).toFixed(3)} seconds, status ${call.statusCode ?? "error"}`} className="absolute top-1 h-2 min-w-px cursor-help rounded-sm hover:brightness-125 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400" style={{ left: `${call.offsetMs / scale * 100}%`, width: `${call.durationMs / scale * 100}%`, backgroundColor: `#${waterfallColor(call.statusCode)}` }} />
                </TooltipTrigger>
                <TooltipContent side="top" sideOffset={8} className="max-w-[min(24rem,calc(100vw-24px))] p-3 text-left">
                  <p className="break-words font-semibold">{call.requestName}</p>
                  <p className="mt-1 break-all font-mono text-[11px] opacity-80">{call.method} {call.url}</p>
                  <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 tabular-nums">
                    <dt className="opacity-70">Profile</dt><dd className="break-words">{call.profile}</dd>
                    {call.stage && <><dt className="opacity-70">Stage</dt><dd className="break-words">{call.stage}</dd></>}
                    <dt className="opacity-70">Execution</dt><dd>{call.executionNumber ?? "Unknown"}</dd>
                    <dt className="opacity-70">Status</dt><dd>{call.statusCode ?? "Error"}</dd>
                    <dt className="opacity-70">Start</dt><dd>{(call.offsetMs / 1000).toFixed(3)} s from run start</dd>
                    <dt className="opacity-70">Duration</dt><dd>{(call.durationMs / 1000).toFixed(3)} s</dd>
                  </dl>
                  {call.error && <p className="mt-2 max-h-24 overflow-auto break-words">{call.error}</p>}
                  {call.estimated && <p className="mt-2 opacity-80">Estimated start time</p>}
                </TooltipContent>
              </Tooltip>)}
            </div></td>
            <td className="whitespace-nowrap px-3 py-1 text-right font-mono text-zinc-200">{(row.durationMs / 1000).toFixed(3)} s</td>
          </tr>; })}</tbody>
        </table>
      </div>}
    <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
      <span>{filtered.length} calls{groupByUser && ` · ${rows.length} user rows`} · Page {currentPage + 1} / {maxPage + 1}</span>
      <div className="flex gap-2"><Button size="sm" variant="outline" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</Button><Button size="sm" variant="outline" disabled={currentPage >= maxPage} onClick={() => setPage(currentPage + 1)}>Next</Button></div>
    </div>
  </div>;
}
