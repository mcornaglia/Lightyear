import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Columns2,
  Copy,
  Download,
  History,
  Layers,
  ListOrdered,
  Repeat,
  TrendingUp,
  ListChecks,
  Loader2,
  Maximize2,
  Minimize2,
  Pencil,
  Play,
  Plus,
  RotateCw,
  Square,
  Timer,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/providers/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Switch } from "@/components/ui/switch";
import { ExecutionReport } from "@/components/execution-report";
import { resultStages, stageResults } from "@/lib/execution-report";
import { ExecutionWaterfall } from "@/components/execution-waterfall";
import { RunComparisonDialog } from "@/components/execution-compare";
import { ConfirmDialog, NamePromptDialog } from "@/components/dialogs";
import { TreePick } from "@/components/tree-pick";
import { ICONS } from "@/lib/tree-pick";
import { pathOf, type TreeNode } from "../../shared/tree";
import { methodIcon, requestItems } from "@/lib/request-items";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatMs, methodClassName, statusClassName } from "@/lib/format";

type RequestRow = {
  id: number;
  collectionId: number;
  name: string;
  method: string;
  url: string;
  folderId: number | null;
  nodeId?: string | null;
};


type ListItem = {
  itemId: number;
  requestId: number;
  instanceId: number | null;
  name: string | null;
  method: string | null;
  url: string | null;
  isInstance: boolean;
};

type RequestInstance = {
  id: number;
  requestId: number;
  name: string;
  url: string;
};

type Stage = {
  itemIds: number[]; mode: "parallel" | "sequential"; repeat: number; name?: string;
  // Unset = the schema's run settings.
  users?: number; rounds?: number; testType?: RunSettings["testType"]; rampDelayMs?: number;
};
type RunSettings = {
  users: number;
  rounds: number;
  testType: "ramp" | "concurrent" | "sequential";
  rampDelayMs: number;
  virtualUserIds: number[];
};

type ExecList = {
  id: number;
  name: string;
  createdAt: Date;
  plan: { stages: Stage[]; run?: RunSettings } | null;
  items: ListItem[];
};

function formatWhen(d: Date | string | null | undefined): string {
  if (!d) return "—";
  const date = d instanceof Date ? d : new Date(d);
  return date.toLocaleString();
}

function runDurationMs(run: {
  startedAt: Date | string;
  finishedAt: Date | string | null;
}): number | null {
  if (!run.finishedAt) return null;
  return new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime();
}

function formatJson(value: string | null | undefined, beautify: boolean, empty: string): string {
  if (!value) return empty;
  if (!beautify) return value;
  try {
    return JSON.stringify(JSON.parse(value), null, 2);
  } catch {
    return value;
  }
}

/** Inline recap with the full execution summary and per-API results. */
function RunRecapPanel({
  runId,
  onClose,
}: {
  runId: number | null;
  onClose: () => void;
}) {
  const recapQuery = trpc.runs.get.useQuery(
    { runId: runId ?? 0 },
    { enabled: runId != null, refetchInterval: (query) => query.state.data?.run.finishedAt ? false : 2000 },
  );
  const data = recapQuery.data;
  const running = data != null && data.run.finishedAt == null;
  const [selectedResultIndex, setSelectedResultIndex] = useState(0);
  const [recapTab, setRecapTab] = useState<"report" | "waterfall" | "details">("report");
  const [recapStage, setRecapStage] = useState<string | null>(null);
  const stages = useMemo(() => resultStages(data?.results ?? []), [data]);
  const activeStage = recapStage != null && stages.includes(recapStage) ? recapStage : null;
  const results = useMemo(() => data == null ? [] : activeStage == null ? data.results : stageResults(data.results, activeStage), [data, activeStage]);
  const [beautified, setBeautified] = useState({
    requestHeaders: true,
    payload: true,
    response: true,
  });

  useEffect(() => {
    if (selectedResultIndex >= results.length) setSelectedResultIndex(0);
  }, [results, selectedResultIndex]);

  const selectedResult = results[selectedResultIndex];
  const toggleBeautified = (section: keyof typeof beautified) =>
    setBeautified((current) => ({ ...current, [section]: !current[section] }));

  const jsonToggle = (section: keyof typeof beautified) => (
    <button
      type="button"
      aria-pressed={beautified[section]}
      onClick={() => toggleBeautified(section)}
      className="rounded border border-zinc-700 px-1.5 py-0.5 text-[10px] font-medium normal-case tracking-normal text-zinc-400 transition-colors hover:border-violet-500/50 hover:text-violet-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
    >
      {beautified[section] ? "Show raw" : "Beautify JSON"}
    </button>
  );

  if (runId == null) return null;

  return (
    <section className="flex h-full min-h-0 w-full flex-col rounded-lg border border-zinc-800 bg-zinc-900 shadow-lg shadow-black/10">
      <div className="flex items-center justify-between gap-3 border-b border-zinc-800 px-4 py-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            Execution recap
            {data && (
              <span className="text-xs font-normal text-zinc-500">
                {data.run.label ?? data.run.collectionName ?? "Run"} · {formatWhen(data.run.startedAt)}
              </span>
            )}
          </h2>
          <p className="mt-0.5 text-xs text-zinc-400">{data?.run.testType ? `${data.run.testType[0].toUpperCase()}${data.run.testType.slice(1)} · ${data.run.userCount} users · ${data.run.rounds} executions per user${data.run.testType === "ramp" ? ` · ${(data.run.rampDelayMs ?? 0) / 1000}s between users` : ""}` : "Detailed results for the selected execution."}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close execution recap"
          className="rounded-md p-1.5 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden p-4">
        {!data ? (
          <div className="flex items-center gap-2 text-sm text-zinc-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        ) : (
          <div className="flex h-full min-h-0 flex-col gap-3">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <Badge
                variant="outline"
                className={
                  running
                    ? "border-sky-500/40 text-sky-400"
                    : "border-emerald-500/40 text-emerald-400"
                }
              >
                {running ? "Running" : "Finished"}
              </Badge>
              <span className="text-zinc-400">
                {data.results.length}
                {data.run.plannedTotal != null &&
                  ` / ${data.run.plannedTotal}`}{" "}
                calls
              </span>
              <span className="text-emerald-400">{data.run.okCount} ok</span>
              <span className="text-amber-400">
                {data.run.failCount} failed
              </span>
              <span className="text-red-400">{data.run.errorCount} errors</span>
              {runDurationMs(data.run) != null && (
                <span className="text-zinc-500">
                  in {formatMs(runDurationMs(data.run)!)}
                </span>
              )}
            </div>
            <div className="flex gap-2" role="group" aria-label="Recap view">
              <Button size="sm" variant={recapTab === "report" ? "secondary" : "ghost"} aria-pressed={recapTab === "report"} onClick={() => setRecapTab("report")}>Report table</Button>
              <Button size="sm" variant={recapTab === "waterfall" ? "secondary" : "ghost"} aria-pressed={recapTab === "waterfall"} onClick={() => setRecapTab("waterfall")}>Waterfall</Button>
              <Button size="sm" variant={recapTab === "details" ? "secondary" : "ghost"} aria-pressed={recapTab === "details"} onClick={() => setRecapTab("details")}>Call details</Button>
            </div>
            {stages.length > 1 && <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Stage">
              <span className="mr-1 text-xs text-zinc-400">Stage</span>
              {[null, ...stages].map((stage) => <Button key={stage ?? ""} size="sm" variant={activeStage === stage ? "secondary" : "outline"} aria-pressed={activeStage === stage} className="h-7 px-2 text-xs" onClick={() => { setRecapStage(stage); setSelectedResultIndex(0); }}>{stage ?? "All stages"}</Button>)}
            </div>}
            {recapTab === "report" ? <ExecutionReport key={activeStage ?? ""} runId={data.run.id} results={results} rounds={activeStage ? null : data.run.rounds} finished={!running} runStartedAt={data.run.startedAt} stage={activeStage ?? undefined} /> : recapTab === "waterfall" ? <ExecutionWaterfall results={results} runStartedAt={data.run.startedAt} /> : results.length === 0 ? (
              <div className="rounded-md border border-zinc-800 py-6 text-center text-xs text-zinc-600">
                No calls recorded yet
              </div>
            ) : (
              <div className="grid min-h-0 flex-1 grid-cols-[minmax(10rem,0.35fr)_minmax(0,1fr)] overflow-hidden rounded-md border border-zinc-800">
                <ScrollArea className="border-r border-zinc-800 bg-zinc-950/60">
                  <div className="flex flex-col gap-0.5 p-1.5">
                    {results.map((r, index) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setSelectedResultIndex(index)}
                        className={`rounded px-2 py-2 text-left text-xs transition-colors ${
                          index === selectedResultIndex
                            ? "bg-zinc-800 text-zinc-100"
                            : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
                        }`}
                      >
                        <span className={`mr-1.5 font-mono ${methodClassName(r.method)}`}>
                          {r.method}
                        </span>
                        <span className="break-words">{r.requestName}</span>
                        <span className="mt-1 flex items-center gap-2 text-[10px] text-zinc-500">
                          {r.userIndex != null && `User ${r.userIndex}${r.stageName && activeStage == null ? ` · ${r.stageName}` : ""} · Execution ${r.executionNumber} · `}
                          {r.statusCode != null ? r.statusCode : "error"} · {formatMs(r.latencyMs)}
                        </span>
                      </button>
                    ))}
                  </div>
                </ScrollArea>
                {selectedResult && (
                  <ScrollArea className="h-full min-h-0">
                    <div className="flex flex-col gap-3 p-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`font-mono text-xs ${methodClassName(selectedResult.method)}`}>
                            {selectedResult.method}
                          </span>
                          <span className="text-sm font-medium text-zinc-200">{selectedResult.requestName}</span>
                          {selectedResult.statusCode != null ? (
                            <Badge variant="outline" className={`font-mono text-[10px] ${statusClassName(selectedResult.statusCode)}`}>
                              {selectedResult.statusCode}
                            </Badge>
                          ) : <Badge variant="outline" className="border-red-500/40 text-[10px] text-red-400">error</Badge>}
                        </div>
                        <p className="mt-1 break-all font-mono text-[11px] text-zinc-500">{selectedResult.url}</p>
                      </div>
                      {selectedResult.error && (
                        <p className="rounded border border-red-500/20 bg-red-500/5 p-2 text-xs text-red-300">{selectedResult.error}</p>
                      )}
                      <div className="grid gap-3 lg:grid-cols-2">
                        <div className="min-w-0">
                          <div className="mb-1 flex items-center justify-between gap-2">
                            <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Request headers</p>
                            {jsonToggle("requestHeaders")}
                          </div>
                          <pre className="max-h-40 overflow-auto rounded bg-zinc-950 p-2 font-mono text-[11px] leading-relaxed text-zinc-300">{formatJson(selectedResult.requestHeaders, beautified.requestHeaders, "No headers captured.")}</pre>
                        </div>
                        <div className="min-w-0">
                          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Response headers</p>
                          <pre className="max-h-40 overflow-auto rounded bg-zinc-950 p-2 font-mono text-[11px] leading-relaxed text-zinc-300">{formatJson(selectedResult.responseHeaders, true, "No headers captured.")}</pre>
                        </div>
                      </div>
                      <div>
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Payload sent</p>
                          {jsonToggle("payload")}
                        </div>
                        <pre className="max-h-48 overflow-auto rounded bg-zinc-950 p-2 font-mono text-[11px] leading-relaxed text-zinc-300">{formatJson(selectedResult.requestBody, beautified.payload, "No payload was sent.")}</pre>
                      </div>
                      <div>
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Response received · {selectedResult.responseSize} B · {formatMs(selectedResult.latencyMs)}</p>
                          {jsonToggle("response")}
                        </div>
                        <pre className="max-h-64 overflow-auto rounded bg-zinc-950 p-2 font-mono text-[11px] leading-relaxed text-zinc-300">{formatJson(selectedResult.responseSnippet, beautified.response, "No response body captured.")}</pre>
                      </div>
                    </div>
                  </ScrollArea>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

type SchemaApi = { key: number; name: string | null; method: string | null; isInstance?: boolean; nodeId?: string | null };

/** One stage per API, in order — same behaviour as a list without a schema. */
const oneByOne = (apis: SchemaApi[]): Stage[] =>
  apis.map((api) => ({ itemIds: [api.key], mode: "sequential", repeat: 1 }));

/** True when the stages are just the APIs one after another with no customization, i.e. the list uses no stages. */
const isStageless = (stages: Stage[], apis: SchemaApi[]) => {
  const flat = stages.flatMap((stage) => stage.itemIds);
  return flat.length === apis.length && flat.every((key, i) => key === apis[i].key) && stages.every((stage) =>
    stage.mode === "sequential" && stage.repeat === 1 && !stage.name?.trim()
    && stage.users == null && stage.rounds == null && stage.testType == null && stage.rampDelayMs == null);
};

function StagesToggle({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-xs text-zinc-300">
      <Switch checked={checked} onCheckedChange={onChange} aria-label="Use stages" />
      <span>Use stages</span>
      <span className="text-zinc-500">Group APIs into ordered, repeatable stages with their own settings.</span>
    </label>
  );
}

function ApiChip({ api, onRemove }: { api: SchemaApi | undefined; onRemove?: () => void }) {
  return (
    <span className="inline-flex h-6 max-w-full items-center gap-1 rounded-md border border-zinc-800 bg-zinc-950 px-1.5 text-xs text-zinc-200">
      {!api || api.name == null ? (
        <span className="text-zinc-600 line-through">deleted request</span>
      ) : (
        <>
          <span className={`font-mono ${methodClassName(api.method ?? "GET")}`}>{api.method}</span>
          {api.isInstance && <span className="text-zinc-500">Instance ·</span>}
          <span className="truncate">{api.name}</span>
        </>
      )}
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={`Remove ${api?.name ?? "API"} from stage`}
          className="rounded text-zinc-500 hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500">
          <X className="h-3 w-3" />
        </button>
      )}
    </span>
  );
}

/** Read-only rendering of the schema; a marker chip opens each parallel or repeated stage. */
function StageChips({ stages, apis }: { stages: Stage[]; apis: Map<number, SchemaApi> }) {
  return (
    <>
      {stages.map((stage, index) => (
        <span key={index} className="contents">
          {index > 0 && <ArrowRight className="h-3 w-3 self-center text-zinc-600" aria-hidden />}
          {(stage.itemIds.length > 1 || stage.repeat > 1 || stage.name) && (
            <span className="inline-flex h-6 items-center gap-1 rounded-md bg-sky-500/10 px-1.5 font-mono text-[11px] text-sky-400"
              title={`${stage.name ?? `Stage ${index + 1}`}: ${stage.mode === "parallel" ? "run together" : "run one after another"}, ${stage.repeat} time${stage.repeat === 1 ? "" : "s"}`}>
              {stage.mode === "parallel" ? <Columns2 className="h-3 w-3" /> : <ArrowRight className="h-3 w-3" />}
              {stage.name && <span className="font-sans">{stage.name}</span>}
              {stage.repeat > 1 && `×${stage.repeat}`}
            </span>
          )}
          {stage.itemIds.map((id, i) => <ApiChip key={`${id}-${i}`} api={apis.get(id)} />)}
        </span>
      ))}
    </>
  );
}

/** Run settings (mode, users, executions) plus ordered stages; each stage runs its APIs together or in sequence, N times. */
function SchemaEditor({ apis, stages, onChange, run, onRunChange, full = false }: {
  apis: SchemaApi[]; stages: Stage[]; onChange: (stages: Stage[]) => void; run: RunSettings; onRunChange: (run: RunSettings) => void; full?: boolean;
}) {
  const byKey = new Map(apis.map((api) => [api.key, api]));
  const [adding, setAdding] = useState<number | null>(null);
  const pickItems = apis.filter((api) => api.name != null).map((api) => ({
    id: String(api.key), nodeId: api.nodeId, label: api.name!, icon: methodIcon(api.method ?? "GET"), hint: api.isInstance ? "Instance" : undefined,
  }));
  const patch = (index: number, next: Partial<Stage>) =>
    onChange(stages.map((stage, i) => (i === index ? { ...stage, ...next } : stage)));
  const move = (index: number, delta: number) => {
    const next = [...stages];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    onChange(next);
  };
  const iconButton = "rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500";

  return (
    <div className={`flex flex-col gap-2 ${full ? "min-h-0 flex-1" : ""}`}>
      <RunSettingsEditor run={run} onChange={onRunChange} />
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-zinc-500">Stages run top to bottom. APIs in no stage are skipped; an API may appear in several stages. Empty stage settings use the ones above.</p>
        <Button size="sm" variant="ghost" className="h-7 shrink-0 text-xs" onClick={() => onChange(oneByOne(apis))}>Reset</Button>
      </div>
      <ScrollArea className={full ? "min-h-0 flex-1" : "max-h-[22rem]"}>
        <ol className="flex flex-col gap-2 pr-2">
          {stages.map((stage, index) => (
            <li key={index} className="rounded-md border border-zinc-800 bg-zinc-950 p-2">
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                <span className="w-5 font-mono text-zinc-500">{index + 1}.</span>
                <Input aria-label={`Stage ${index + 1} name`} placeholder={`Stage ${index + 1}`} maxLength={80} value={stage.name ?? ""}
                  onChange={(e) => patch(index, { name: e.target.value || undefined })}
                  className="h-7 w-36 bg-zinc-900 px-1.5 text-xs" />
                <div className="flex rounded-md border border-zinc-800" role="group" aria-label={`Stage ${index + 1} order`}>
                  {(["sequential", "parallel"] as const).map((mode) => (
                    <button key={mode} type="button" aria-pressed={stage.mode === mode} onClick={() => patch(index, { mode })}
                      title={mode === "parallel" ? "APIs run together" : "APIs run in order"} aria-label={mode === "parallel" ? "Together" : "In order"}
                      className={`p-1.5 first:rounded-l-md last:rounded-r-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${stage.mode === mode ? "bg-zinc-800 text-zinc-100" : "hover:text-zinc-200"}`}>
                      {mode === "parallel" ? <Columns2 className="h-3 w-3" /> : <ArrowRight className="h-3 w-3" />}
                    </button>
                  ))}
                </div>
                <IconNumber icon={Repeat} title="Repeat the stage" label={`Stage ${index + 1} repeat count`} max={100}
                  value={stage.repeat} onChange={(repeat) => patch(index, { repeat: repeat ?? 1 })} />
                <TestModeIcons value={stage.testType} inherited={run.testType} label={`Stage ${index + 1} mode`}
                  onChange={(testType) => patch(index, { testType })} />
                {(stage.testType ?? run.testType) === "ramp" && (
                  <IconNumber icon={Timer} title="Seconds between users" label={`Stage ${index + 1} seconds between users`} max={60} step={0.1}
                    value={stage.rampDelayMs == null ? undefined : stage.rampDelayMs / 1000} placeholder={run.rampDelayMs / 1000}
                    onChange={(s) => patch(index, { rampDelayMs: s == null ? undefined : Math.round(s * 1000) })} min={0} />
                )}
                <IconNumber icon={Users} title="Users" label={`Stage ${index + 1} users`} max={200}
                  value={stage.users} placeholder={run.virtualUserIds.length || run.users} onChange={(users) => patch(index, { users })} />
                <IconNumber icon={RotateCw} title="Executions per user" label={`Stage ${index + 1} executions per user`} max={20}
                  value={stage.rounds} placeholder={run.rounds} onChange={(rounds) => patch(index, { rounds })} />
                <span className="ml-auto flex">
                  <button type="button" className={iconButton} disabled={index === 0} onClick={() => move(index, -1)} aria-label="Move stage up"><ArrowUp className="h-3.5 w-3.5" /></button>
                  <button type="button" className={iconButton} disabled={index === stages.length - 1} onClick={() => move(index, 1)} aria-label="Move stage down"><ArrowDown className="h-3.5 w-3.5" /></button>
                  <button type="button" className={iconButton} onClick={() => onChange(stages.filter((_, i) => i !== index))} aria-label="Remove stage"><Trash2 className="h-3.5 w-3.5" /></button>
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {stage.itemIds.map((id, i) => (
                  <ApiChip key={`${id}-${i}`} api={byKey.get(id)}
                    onRemove={() => patch(index, { itemIds: stage.itemIds.filter((_, j) => j !== i) })} />
                ))}
                <button type="button" aria-expanded={adding === index} onClick={() => setAdding(adding === index ? null : index)}
                  className="h-6 rounded-md border border-dashed border-zinc-700 bg-zinc-950 px-1.5 text-xs text-zinc-400 hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500">
                  {adding === index ? "Done" : "+ Add API"}
                </button>
              </div>
              {adding === index && (
                <TreePick
                  className="mt-2 rounded-md border border-zinc-800 bg-zinc-900 [--pzp-height:14rem]"
                  search
                  remember="ly.schema-pick.collapsed"
                  empty="No APIs in this list."
                  items={pickItems}
                  mode="many"
                  value={stage.itemIds.map(String)}
                  onChange={(ids) => {
                    const picked = new Set(ids.map(Number));
                    const kept = stage.itemIds.filter((id) => picked.has(id));
                    patch(index, { itemIds: [...new Set([...kept, ...picked])] });
                  }}
                />
              )}
            </li>
          ))}
        </ol>
      </ScrollArea>
      <Button size="sm" variant="outline" className="self-start border-zinc-800 text-xs"
        onClick={() => onChange([...stages, { itemIds: [], mode: "sequential", repeat: 1 }])}>
        <Plus className="mr-1 h-3.5 w-3.5" /> Add stage
      </Button>
    </div>
  );
}

/** Stageless list: every user runs the APIs in order, using the run settings (mode, users, executions). */
function StagelessEditor({ apis, run, onRunChange, full = false }: { apis: SchemaApi[]; run: RunSettings; onRunChange: (run: RunSettings) => void; full?: boolean }) {
  return (
    <div className={`flex flex-col gap-2 ${full ? "min-h-0 flex-1" : ""}`}>
      <RunSettingsEditor run={run} onChange={onRunChange} />
      <p className="text-xs text-zinc-500">Each user runs these {apis.length} API{apis.length === 1 ? "" : "s"} in order, once per execution.</p>
      <ScrollArea className={full ? "min-h-0 flex-1" : "max-h-[16rem]"}>
        <div className="flex flex-wrap gap-1.5 pr-2">
          {apis.map((api) => <ApiChip key={api.key} api={api} />)}
        </div>
      </ScrollArea>
    </div>
  );
}

/** Empty stages are dropped; null when nothing is left to run. */
function cleanStages(stages: Stage[]): Stage[] | null {
  const kept = stages.filter((stage) => stage.itemIds.length > 0);
  return kept.length ? kept : null;
}

const dialogSize = (full: boolean) =>
  `border-zinc-800 bg-zinc-900 ${full ? "flex h-[calc(100vh-2rem)] max-h-none w-[calc(100vw-2rem)] max-w-none flex-col sm:max-w-none" : "sm:max-w-2xl"}`;

function FullPageButton({ full, onToggle }: { full: boolean; onToggle: () => void }) {
  return (
    <button type="button" onClick={onToggle} title={full ? "Restore" : "Full page"} aria-label={full ? "Restore" : "Full page"}
      className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500">
      {full ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
    </button>
  );
}

const DEFAULT_RUN: RunSettings = { users: 1, rounds: 1, testType: "concurrent", rampDelayMs: 1000, virtualUserIds: [] };
const settingsKey = (listId: number) => `ly.list-settings.${listId}`;

/** Settings from before they moved into the schema (kept in this browser), to prefill it. */
function legacyRun(listId: number): RunSettings {
  try {
    const s = JSON.parse(localStorage.getItem(settingsKey(listId)) ?? "null");
    if (!s) return DEFAULT_RUN;
    return { users: s.users ?? 1, rounds: s.rounds ?? 1, testType: s.testType ?? "concurrent",
      rampDelayMs: Math.round((s.rampDelaySeconds ?? 1) * 1000), virtualUserIds: s.virtualUserIds ?? [] };
  } catch {
    return DEFAULT_RUN;
  }
}

const TEST_MODES = [
  { value: "concurrent", label: "Concurrent", hint: "All users start together.", Icon: Layers },
  { value: "ramp", label: "Ramp", hint: "A new user starts every few seconds.", Icon: TrendingUp },
  { value: "sequential", label: "Sequential", hint: "Each user finishes before the next starts.", Icon: ListOrdered },
] as const;

function runSummary(run: RunSettings) {
  const mode = TEST_MODES.find((m) => m.value === run.testType) ?? TEST_MODES[0];
  const users = run.virtualUserIds.length || run.users;
  return `${mode.label}${run.testType === "ramp" ? ` (every ${run.rampDelayMs / 1000}s)` : ""} · ${users} user${users === 1 ? "" : "s"} × ${run.rounds} execution${run.rounds === 1 ? "" : "s"}`;
}

/** Icon + compact number; empty means "use the placeholder (inherited) value" when `value` may be undefined. */
function IconNumber({ icon: Icon, title, label, value, placeholder, onChange, min = 1, max, step }: {
  icon: typeof Users; title: string; label: string; value: number | undefined; placeholder?: number;
  onChange: (value: number | undefined) => void; min?: number; max: number; step?: number;
}) {
  return (
    <label className="flex items-center gap-1" title={title}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      <Input type="number" aria-label={label} min={min} max={max} step={step} value={value ?? ""} placeholder={placeholder == null ? undefined : String(placeholder)}
        onChange={(e) => onChange(e.target.value === "" ? undefined : Math.max(min, Math.min(max, Number(e.target.value) || min)))}
        className="h-7 w-14 bg-zinc-900 px-1.5 text-xs" />
    </label>
  );
}

/** Concurrent / ramp / sequential as icons; with `inherited`, clicking the active one goes back to inheriting. */
function TestModeIcons({ value, inherited, label, onChange }: {
  value: RunSettings["testType"] | undefined; inherited?: RunSettings["testType"]; label: string; onChange: (value: RunSettings["testType"] | undefined) => void;
}) {
  const shown = value ?? inherited;
  return (
    <div className="flex rounded-md border border-zinc-800" role="radiogroup" aria-label={label}>
      {TEST_MODES.map(({ value: mode, label: name, hint, Icon }) => (
        <button key={mode} type="button" role="radio" aria-checked={shown === mode} aria-label={name}
          title={`${name} — ${hint}${inherited && value == null && shown === mode ? " (from the run settings)" : ""}`}
          onClick={() => onChange(inherited && value === mode ? undefined : mode)}
          className={`p-1.5 first:rounded-l-md last:rounded-r-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${shown === mode ? (value == null && inherited ? "bg-zinc-800 text-zinc-300" : "bg-violet-600/20 text-violet-300") : "text-zinc-500 hover:text-zinc-200"}`}>
          <Icon className="h-3.5 w-3.5" />
        </button>
      ))}
    </div>
  );
}

function RunSettingsEditor({ run, onChange }: { run: RunSettings; onChange: (run: RunSettings) => void }) {
  const virtualUsersQuery = trpc.virtualUsers.list.useQuery();
  const set = (patch: Partial<RunSettings>) => onChange({ ...run, ...patch });
  // Drop remembered profiles that were deleted since.
  const picked = run.virtualUserIds.filter((id) => virtualUsersQuery.data?.some((user) => user.id === id));
  const virtualMode = picked.length > 0;
  const mode = TEST_MODES.find((m) => m.value === run.testType) ?? TEST_MODES[0];
  return (
    <div className="rounded-md border border-zinc-800 bg-zinc-950 p-2">
      <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-400">
        <TestModeIcons value={run.testType} label="Mode" onChange={(testType) => testType && set({ testType })} />
        {run.testType === "ramp" && (
          <IconNumber icon={Timer} title="Seconds between users" label="Delay between users in seconds" min={0} max={60} step={0.1}
            value={run.rampDelayMs / 1000} onChange={(s) => set({ rampDelayMs: Math.round((s ?? 0) * 1000) })} />
        )}
        <div className="flex items-center gap-1.5">
          {virtualMode ? (
            <span className="flex items-center gap-1" title="Users (one per profile)"><Users className="h-3.5 w-3.5" aria-hidden />{picked.length}</span>
          ) : (
            <IconNumber icon={Users} title="Users — each runs the whole schema for every execution. Maximum 200." label="Users" max={200}
              value={run.users} onChange={(users) => set({ users: users ?? 1 })} />
          )}
          {virtualUsersQuery.data && virtualUsersQuery.data.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" className="h-7 min-w-0 border-zinc-800 px-2 text-xs">
                  <span className="truncate">{virtualMode ? `As ${picked.length} profiles` : "Run as…"}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="border-zinc-800 bg-zinc-900">
                <DropdownMenuLabel className="text-xs text-zinc-500">Profiles override the user count</DropdownMenuLabel>
                {virtualUsersQuery.data.map((user) => (
                  <DropdownMenuCheckboxItem key={user.id} checked={picked.includes(user.id)}
                    onSelect={(e) => e.preventDefault()}
                    onCheckedChange={(checked) => set({ virtualUserIds: checked ? [...picked, user.id] : picked.filter((id) => id !== user.id) })}
                    className="text-xs">
                    {user.name}
                    <span className="ml-2 text-zinc-600">{user.projectName} · {user.authType}</span>
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        <IconNumber icon={RotateCw} title="Executions — how many times each user runs the whole schema" label="Executions per user" max={20}
          value={run.rounds} onChange={(rounds) => set({ rounds: rounds ?? 1 })} />
      </div>
      <p className="mt-2 text-[11px] text-zinc-500">{mode.hint} {runSummary({ ...run, virtualUserIds: picked })}.</p>
    </div>
  );
}

function ListCard({
  list,
  nodeOf,
  depth,
  open,
  onToggle,
  onDeleted,
  onShowRecap,
  onRunDeleted,
}: {
  list: ExecList;
  nodeOf: Map<number, string | null | undefined>;
  depth: number;
  open: boolean;
  onToggle: () => void;
  onDeleted: () => void;
  onShowRecap: (runId: number) => void;
  onRunDeleted: (runId: number) => void;
}) {
  const utils = trpc.useUtils();
  const [activeRunId, setActiveRunId] = useState<number | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [compareIds, setCompareIds] = useState<number[]>([]);
  const [comparing, setComparing] = useState<[number, number] | null>(null);
  const [renamingRun, setRenamingRun] = useState<{ id: number; label: string } | null>(null);
  const [deletingRun, setDeletingRun] = useState<number | null>(null);
  const [cloneOpen, setCloneOpen] = useState(false);
  const toggleCompare = (id: number) =>
    setCompareIds((ids) => ids.includes(id) ? ids.filter((x) => x !== id) : [...ids.slice(-1), id]);
  const [schemaOpen, setSchemaOpen] = useState(false);
  const [draft, setDraft] = useState<Stage[]>([]);
  const [draftRun, setDraftRun] = useState<RunSettings>(DEFAULT_RUN);
  const [draftStaged, setDraftStaged] = useState(false);
  const [full, setFull] = useState(false);

  const apis: SchemaApi[] = list.items.map((item) => ({ key: item.itemId, name: item.name, method: item.method, isInstance: item.isInstance, nodeId: nodeOf.get(item.requestId) }));
  const apisByKey = new Map(apis.map((api) => [api.key, api]));
  const stages = list.plan?.stages ?? oneByOne(apis);
  const stageful = list.plan != null && !isStageless(list.plan.stages, apis);
  // Clamp the API box to two rows; "…" appears only when chips overflow.
  const chipsRef = useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  const [schemaExpanded, setSchemaExpanded] = useState(false);
  useEffect(() => {
    const el = chipsRef.current;
    if (!el) return;
    const measure = () => setOverflowing(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [list]);

  // Poll live progress while a run is active.
  const progressQuery = trpc.runs.progress.useQuery(
    { runId: activeRunId ?? 0 },
    {
      enabled: activeRunId != null,
      refetchInterval: activeRunId != null ? 1000 : false,
    },
  );
  const progress = progressQuery.data;

  useEffect(() => {
    if (!progress?.finished || activeRunId == null) return;
    toast.success(
      `"${list.name}" finished — ${progress.completed} calls: ${progress.ok} ok, ${progress.failed} failed`,
    );
    onShowRecap(activeRunId);
    setActiveRunId(null);
    utils.runs.list.invalidate();
    utils.metrics.overview.invalidate();
    historyQuery.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [progress?.finished]);

  const run = trpc.lists.run.useMutation({
    onSuccess: (data) => {
      stop.reset();
      setActiveRunId(data.runId);
      utils.runs.list.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const stop = trpc.runs.stop.useMutation({
    onError: (e) => toast.error(e.message),
  });
  const renameRun = trpc.runs.rename.useMutation({
    onSuccess: (data) => {
      setRenamingRun(null);
      utils.runs.list.invalidate();
      utils.runs.get.invalidate({ runId: data.runId });
    },
    onError: (e) => toast.error(e.message),
  });
  const deleteRun = trpc.runs.delete.useMutation({
    onSuccess: (data) => {
      setDeletingRun(null);
      setCompareIds((ids) => ids.filter((id) => id !== data.runId));
      onRunDeleted(data.runId);
      utils.runs.list.invalidate();
      utils.metrics.overview.invalidate();
      toast.success(`Deleted run #${data.runId}`);
    },
    onError: (e) => {
      setDeletingRun(null);
      toast.error(e.message);
    },
  });
  const clone = trpc.lists.clone.useMutation({
    onSuccess: (copy) => {
      setCloneOpen(false);
      utils.lists.list.invalidate();
      toast.success(`Created "${copy.name}"`);
    },
    onError: (e) => toast.error(e.message),
  });
  const [exporting, setExporting] = useState(false);
  const exportList = async () => {
    setExporting(true);
    try {
      const { bundle, skipped } = await utils.lists.export.fetch({ id: list.id });
      const url = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `${list.name.replace(/[^\w-]+/g, "_")}.execution-list.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success(skipped ? `Exported "${list.name}" — ${skipped} deleted API${skipped === 1 ? "" : "s"} left out` : `Exported "${list.name}"`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Export failed");
    } finally {
      setExporting(false);
    }
  };
  const del = trpc.lists.delete.useMutation({
    onSuccess: () => {
      try {
        localStorage.removeItem(settingsKey(list.id));
      } catch {
        // ignore
      }
      onDeleted();
      toast.success(`Deleted "${list.name}"`);
    },
    onError: (e) => toast.error(e.message),
  });
  const savePlan = trpc.lists.updatePlan.useMutation({
    onSuccess: () => {
      utils.lists.list.invalidate();
      setSchemaOpen(false);
      toast.success("Execution schema saved");
    },
    onError: (e) => toast.error(e.message),
  });

  const historyQuery = trpc.runs.list.useQuery(
    { execListId: list.id, limit: 20 },
    { enabled: historyOpen },
  );

  const virtualUsersQuery = trpc.virtualUsers.list.useQuery();
  const runSettings = list.plan?.run;
  // Drop profiles that were deleted since the schema was saved.
  const runInput = runSettings && (!runSettings.virtualUserIds.length || virtualUsersQuery.data) && { ...runSettings, virtualUserIds: runSettings.virtualUserIds.filter((id) => virtualUsersQuery.data?.some((user) => user.id === id)) };
  const busy = activeRunId != null || run.isPending;
  const multiStage = stageful && list.plan!.stages.length > 1;
  const openSchema = () => {
    setDraft(list.plan?.stages ?? oneByOne(apis));
    setDraftStaged(stageful);
    setDraftRun(list.plan?.run ?? legacyRun(list.id));
    setSchemaOpen(true);
  };

  return (
    <div className="ly-tree-node min-w-0" data-open={open}>
      <div className="ly-tree-row" style={{ "--d": depth } as CSSProperties} onClick={onToggle}>
        <button type="button" className="ly-tree-caret" aria-expanded={open}
          aria-label={open ? `Collapse ${list.name}` : `Expand ${list.name}`}>
          <span dangerouslySetInnerHTML={{ __html: ICONS.caret }} />
        </button>
        <ListChecks className="h-4 w-4 shrink-0 text-violet-400" />
        <span className="min-w-0 flex-1 truncate text-zinc-100" title={list.name}>{list.name}</span>
        <span className="shrink-0 text-zinc-500">
          {list.items.length} API{list.items.length === 1 ? "" : "s"}
          {stageful && ` · ${list.plan!.stages.length} stage${list.plan!.stages.length === 1 ? "" : "s"}`}
        </span>
        <span className="flex shrink-0 items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          {/* Stages carry their own settings, so a single summary would mislead. */}
          {!multiStage && (runSettings ? (
            <button type="button" onClick={openSchema} title="Change in the execution schema"
              className="min-w-0 max-w-56 truncate text-left text-[11px] text-zinc-400 hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500">
              {runSummary(runInput ?? runSettings)}
            </button>
          ) : (
            <button type="button" onClick={openSchema}
              className="min-w-0 max-w-56 truncate text-left text-[11px] text-amber-400 hover:text-amber-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500">
              Set mode, users and executions in the execution schema
            </button>
          ))}
            <Button size="sm" className="h-7 bg-violet-600 px-2.5 text-white hover:bg-violet-500" disabled={busy || list.items.length === 0 || !runInput}
              title={runInput ? undefined : "Set mode, users and executions in the execution schema first"}
              onClick={() => runInput && run.mutate({ id: list.id, ...runInput })}>
              {busy ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Play className="mr-1 h-3.5 w-3.5" />}
              {activeRunId != null ? "Running…" : "Play"}
            </Button>
            <Button size="sm" variant="outline" className="h-7 border-zinc-800 px-2" title="Execution history" aria-label="Execution history"
              aria-pressed={historyOpen} onClick={() => setHistoryOpen((v) => !v)}>
              <History className="h-3.5 w-3.5" />
            </Button>
            <Button size="sm" variant="outline" className="h-7 border-zinc-800 px-2" title="Clone list" aria-label="Clone list"
              onClick={() => setCloneOpen(true)}>
              <Copy className="h-3.5 w-3.5" />
            </Button>
            <Button size="sm" variant="outline" className="h-7 border-zinc-800 px-2" title="Export list to a file" aria-label="Export list"
              disabled={exporting} onClick={exportList}>
              {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            </Button>
            <Button size="sm" variant="outline" className="h-7 border-zinc-800 px-2" title="Delete list" aria-label="Delete list"
              disabled={del.isPending} onClick={() => del.mutate({ id: list.id })}>
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
        </span>
      </div>
      {open && (
        <div className="ly-tree-kids" style={{ "--d": depth + 1 } as CSSProperties}>
          <div className="flex flex-col gap-2">
        <div className="relative">
          <button
            type="button"
            onClick={openSchema}
            title="View all APIs and edit the execution schema"
            className="w-full rounded-md border border-zinc-800 p-1.5 pr-9 text-left transition-colors hover:border-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
          >
            <div ref={chipsRef} className={`flex flex-wrap gap-1 ${schemaExpanded ? "" : "max-h-[3.25rem] overflow-hidden"}`}>
              <StageChips stages={stages} apis={apisByKey} />
            </div>
          </button>
          {(overflowing || schemaExpanded) && (
            <button type="button" onClick={() => setSchemaExpanded(!schemaExpanded)} aria-expanded={schemaExpanded}
              title={schemaExpanded ? "Collapse the execution schema" : "Expand the execution schema"}
              aria-label={schemaExpanded ? "Collapse the execution schema" : "Expand the execution schema"}
              className="absolute right-1.5 top-1.5 flex h-6 items-center rounded-md border border-zinc-700 bg-zinc-900 px-1 text-zinc-300 hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500">
              {schemaExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
          )}
        </div>

        {/* Live progress */}
        {activeRunId != null && (
          <div className="rounded-md border border-zinc-800 bg-zinc-950 p-3">
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="flex items-center gap-2 text-zinc-400">
                <Loader2 className="h-3 w-3 animate-spin" />
                {progress ? (
                  <>
                    {progress.completed}
                    {progress.planned != null && ` / ${progress.planned}`} calls
                  </>
                ) : "Starting…"}
              </span>
              <span className="flex items-center gap-2">
                {progress?.percent != null && (
                  <span className="font-mono text-emerald-400">
                    {progress.percent}%
                  </span>
                )}
                <Button
                  size="sm"
                  variant="destructive"
                  className="h-6 px-2 text-xs"
                  disabled={stop.isPending || stop.data?.stopped}
                  onClick={() => stop.mutate({ runId: activeRunId })}
                >
                  <Square className="h-3 w-3" />
                  {stop.data?.stopped ? "Stopping…" : "Stop"}
                </Button>
              </span>
            </div>
            <Progress value={progress?.percent ?? 0} className="h-1.5" />
            {progress && (
              <div className="mt-1.5 flex gap-3 text-[11px]">
                <span className="text-emerald-400">{progress.ok} ok</span>
                <span className="text-red-400">{progress.failed} failed</span>
              </div>
            )}
          </div>
        )}

        {/* Execution history */}
        {historyOpen && (
          <div className="rounded-md border border-zinc-800 bg-zinc-950 p-2">
            {(historyQuery.data ?? []).length === 0 ? (
              <p className="px-1 py-2 text-xs text-zinc-600">
                No runs recorded for this list yet.
              </p>
            ) : (
              <div className="flex flex-col">
                {(historyQuery.data ?? []).map((r) => {
                  const duration = runDurationMs(r);
                  const failed = r.failCount + r.errorCount;
                  return (
                    <div key={r.id} className="flex items-center gap-1 rounded hover:bg-zinc-900">
                      <input
                        type="checkbox"
                        className="ml-2 h-3.5 w-3.5 shrink-0 accent-violet-500"
                        checked={compareIds.includes(r.id)}
                        disabled={duration == null}
                        onChange={() => toggleCompare(r.id)}
                        aria-label={`Select run ${r.id} for comparison`}
                        title={duration == null ? "Wait for the run to finish" : "Select to compare"}
                      />
                    <button
                      onClick={() => onShowRecap(r.id)}
                      className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5 rounded px-2 py-1.5 text-left text-xs"
                      title="Open recap"
                    >
                      <span className="text-zinc-500">
                        {formatWhen(r.startedAt)}
                      </span>
                      {r.label && <span className="font-medium text-zinc-200">{r.label}</span>}
                      <span className="text-zinc-400">
                        {r.testType && `${r.testType} · `}
                        {r.total}
                        {r.plannedTotal != null && r.finishedAt == null
                          ? ` / ${r.plannedTotal}`
                          : ""}{" "}
                        calls
                      </span>
                      <span className="text-emerald-400">{r.okCount} ok</span>
                      <span
                        className={failed > 0 ? "text-red-400" : "text-zinc-600"}
                      >
                        {failed} failed
                      </span>
                      {duration != null ? (
                        <span className="font-mono text-zinc-500">
                          {formatMs(duration)}
                        </span>
                      ) : (
                        <span className="flex items-center gap-1 text-sky-400">
                          <Loader2 className="h-3 w-3 animate-spin" /> running
                        </span>
                      )}
                    </button>
                    <button type="button" onClick={() => setRenamingRun({ id: r.id, label: r.label ?? "" })}
                      title="Rename run" aria-label={`Rename run ${r.id}`}
                      className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500">
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" onClick={() => setDeletingRun(r.id)}
                      title="Delete run" aria-label={`Delete run ${r.id}`}
                      className="mr-1 rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-red-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                    </div>
                  );
                })}
                <div className="mt-1 flex items-center justify-between gap-2 border-t border-zinc-800 px-2 pt-2">
                  <span className="text-[11px] text-zinc-500">
                    {compareIds.length === 2 ? "2 runs selected" : "Tick two finished runs to compare their timing"}
                  </span>
                  <Button size="sm" variant="outline" className="h-7 border-zinc-800 px-2 text-xs" disabled={compareIds.length !== 2}
                    onClick={() => setComparing([compareIds[0], compareIds[1]])}>
                    <Columns2 className="mr-1 h-3.5 w-3.5" /> Compare
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
          </div>
        </div>
      )}

      <RunComparisonDialog runIds={comparing} onClose={() => setComparing(null)} />
      {cloneOpen && (
        <NamePromptDialog
          open
          title={`Clone "${list.name}"`}
          description="Copies the APIs and execution schema into a new list. Run history is not copied."
          label="Name of the new list"
          initialValue={`${list.name} (copy)`}
          submitLabel="Clone"
          loading={clone.isPending}
          onCancel={() => setCloneOpen(false)}
          onSubmit={(name) => clone.mutate({ id: list.id, name })}
        />
      )}
      {renamingRun && (
        <NamePromptDialog
          key={renamingRun.id}
          open
          title={`Rename run #${renamingRun.id}`}
          description="The name is shown in the execution history and in comparisons."
          label="Name"
          placeholder="e.g. Before the cache change"
          initialValue={renamingRun.label}
          loading={renameRun.isPending}
          onCancel={() => setRenamingRun(null)}
          onSubmit={(label) => renameRun.mutate({ runId: renamingRun.id, label })}
        />
      )}
      <ConfirmDialog
        open={deletingRun != null}
        title={`Delete run #${deletingRun}?`}
        description="The run and all of its recorded calls are removed permanently, including from metrics. This cannot be undone."
        loading={deleteRun.isPending}
        onCancel={() => setDeletingRun(null)}
        onConfirm={() => deletingRun != null && deleteRun.mutate({ runId: deletingRun })}
      />

      <Dialog open={schemaOpen} onOpenChange={setSchemaOpen}>
        <DialogContent className={dialogSize(full)}>
          <DialogHeader className="flex-row items-center gap-2 pr-8">
            <DialogTitle className="flex-1">{list.name} · execution schema</DialogTitle>
            <FullPageButton full={full} onToggle={() => setFull(!full)} />
          </DialogHeader>
          <StagesToggle checked={draftStaged} onChange={(on) => { setDraftStaged(on); if (!on) setDraft(oneByOne(apis)); }} />
          {draftStaged
            ? <SchemaEditor apis={apis} stages={draft} onChange={setDraft} run={draftRun} onRunChange={setDraftRun} full={full} />
            : <StagelessEditor apis={apis} run={draftRun} onRunChange={setDraftRun} full={full} />}
          <div className="flex justify-end gap-2">
            <Button variant="outline" className="border-zinc-800" onClick={() => setSchemaOpen(false)}>Cancel</Button>
            <Button className="bg-violet-600 text-white hover:bg-violet-500" disabled={savePlan.isPending || busy || !(draftStaged ? cleanStages(draft) : apis.length > 0)}
              onClick={() => {
                const cleaned = draftStaged ? cleanStages(draft) : oneByOne(apis);
                if (cleaned) savePlan.mutate({ id: list.id, plan: { stages: cleaned, run: draftRun } });
              }}>
              Save schema
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function Lists() {
  const utils = trpc.useUtils();
  const listsQuery = trpc.lists.list.useQuery();
  const requestsQuery = trpc.requests.listAll.useQuery();
  const instancesQuery = trpc.requestInstances.listAll.useQuery();
  const treeQuery = trpc.tree.sync.useQuery(undefined, { retry: false });

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [createStages, setCreateStages] = useState<Stage[] | null>(null);
  const [createStaged, setCreateStaged] = useState(false);
  const [createRun, setCreateRun] = useState<RunSettings>(DEFAULT_RUN);
  const [createFull, setCreateFull] = useState(false);
  const [recapRunId, setRecapRunId] = useState<number | null>(null);
  const importInput = useRef<HTMLInputElement>(null);

  const importList = trpc.lists.import.useMutation({
    onSuccess: (result) => {
      utils.lists.list.invalidate();
      utils.requests.listAll.invalidate();
      utils.requestInstances.listAll.invalidate();
      const { projects, collections, requests, instances } = result.created;
      const added = [[projects, "project"], [collections, "collection"], [requests, "API"], [instances, "instance"]]
        .filter(([count]) => (count as number) > 0).map(([count, label]) => `${count} new ${label}${count === 1 ? "" : "s"}`);
      toast.success(`Imported "${result.name}" (${result.items} APIs)${added.length ? ` — ${added.join(", ")}` : " — all APIs already existed"}`);
    },
    onError: (e) => toast.error(e.message),
  });
  const pickImportFile = async (file: File | undefined) => {
    if (file) importList.mutate({ json: await file.text() });
  };

  const create = trpc.lists.create.useMutation({
    onSuccess: () => {
      utils.lists.list.invalidate();
      setCreateOpen(false);
      setName("");
      setSelected(new Set());
      setCreateStages(null);
      setCreateStaged(false);
      setCreateRun(DEFAULT_RUN);
      toast.success("Execution list created");
    },
    onError: (e) => toast.error(e.message),
  });

  const lists = (listsQuery.data ?? []) as ExecList[];
  const nodeOf = new Map((requestsQuery.data ?? []).map((r) => [r.id, (r as RequestRow).nodeId]));
  const nodes = treeQuery.data?.nodes;

  // Group rows default expanded, lists default collapsed; both persist per browser.
  const [treeState, setTreeState] = useState<{ closed: Set<string>; open: Set<string> }>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("ly.lists-tree.collapsed") || "null");
      if (Array.isArray(saved)) return { closed: new Set(saved as string[]), open: new Set<string>() };
      if (saved && typeof saved === "object") {
        return { closed: new Set((saved.closed ?? []) as string[]), open: new Set((saved.open ?? []) as string[]) };
      }
    } catch {
      /* ignore */
    }
    return { closed: new Set<string>(), open: new Set<string>() };
  });
  const persistTree = (state: { closed: Set<string>; open: Set<string> }) => {
    try {
      localStorage.setItem("ly.lists-tree.collapsed", JSON.stringify({ closed: [...state.closed], open: [...state.open] }));
    } catch {
      /* ignore */
    }
  };
  const toggleGroup = (key: string) => setTreeState((state) => {
    const closed = new Set(state.closed);
    if (closed.has(key)) closed.delete(key);
    else closed.add(key);
    const next = { ...state, closed };
    persistTree(next);
    return next;
  });
  const toggleList = (id: number) => setTreeState((state) => {
    const open = new Set(state.open);
    const key = `list:${id}`;
    if (open.has(key)) open.delete(key);
    else open.add(key);
    const next = { ...state, open };
    persistTree(next);
    return next;
  });

  // Lists file under the collection/view (or project) of their first request that resolves in the tree.
  const tree = useMemo(() => {
    if (nodes == null) return null;
    type Row =
      | { kind: "group"; key: string; type: string; name: string; depth: number; count: number }
      | { kind: "list"; list: ExecList; depth: number };
    const kidsOf = new Map<string | null, TreeNode[]>();
    for (const n of nodes) kidsOf.set(n.parentId, [...(kidsOf.get(n.parentId) ?? []), n]);
    const bySort = (a: TreeNode, b: TreeNode) =>
      (a.sortOrder || 0) - (b.sortOrder || 0) || a.name.localeCompare(b.name);
    const direct = new Map<string, ExecList[]>();
    const unfiled: ExecList[] = [];
    for (const list of lists) {
      let group: TreeNode | null = null;
      for (const item of list.items) {
        const path = pathOf(nodes, nodeOf.get(item.requestId));
        if (path.length) {
          group = path.find((n) => n.type === "collection" || n.type === "view") ?? path.find((n) => n.type === "project") ?? null;
          break;
        }
      }
      if (group) direct.set(group.id, [...(direct.get(group.id) ?? []), list]);
      else unfiled.push(list);
    }
    const rows: Row[] = [];
    const emit = (project: TreeNode) => {
      const own = direct.get(project.id) ?? [];
      const parts = (kidsOf.get(project.id) ?? [])
        .filter((n) => n.type === "collection" || n.type === "view")
        .sort(bySort);
      const counts = parts.map((p) => direct.get(p.id)?.length ?? 0);
      const count = own.length + counts.reduce((a, b) => a + b, 0);
      if (!count) return;
      rows.push({ kind: "group", key: project.id, type: project.type, name: project.name, depth: 0, count });
      parts.forEach((p, i) => {
        if (!counts[i]) return;
        rows.push({ kind: "group", key: p.id, type: p.type, name: p.name, depth: 1, count: counts[i] });
        for (const l of direct.get(p.id)!) rows.push({ kind: "list", list: l, depth: 2 });
      });
      for (const l of own) rows.push({ kind: "list", list: l, depth: 1 });
    };
    for (const project of (kidsOf.get(null) ?? []).filter((n) => n.type === "project").sort(bySort)) emit(project);
    if (unfiled.length) {
      rows.push({ kind: "group", key: "unfiled", type: "unfiled", name: "Unfiled", depth: 0, count: unfiled.length });
      for (const l of unfiled) rows.push({ kind: "list", list: l, depth: 1 });
    }
    return rows;
  }, [lists, nodeOf, nodes]);

  const visibleRows = useMemo(() => {
    if (tree == null) return [];
    const out: typeof tree = [];
    let skip = Number.POSITIVE_INFINITY;
    for (const row of tree) {
      if (row.kind === "group") {
        if (row.depth >= skip) continue;
        out.push(row);
        skip = treeState.closed.has(row.key) ? row.depth + 1 : Number.POSITIVE_INFINITY;
      } else if (row.depth < skip) {
        out.push(row);
      }
    }
    return out;
  }, [tree, treeState.closed]);

  // Picked APIs keyed by their position in the new list.
  const pickedItems = Array.from(selected).map((key) => {
    const [kind, id] = key.split(":");
    if (kind === "request") return { requestId: Number(id) };
    const instance = (instancesQuery.data ?? []).find((candidate) => candidate.id === Number(id));
    return { requestId: instance?.requestId ?? 0, instanceId: Number(id) };
  });
  const pickedApis: SchemaApi[] = pickedItems.map((item, index) => {
    const request = (requestsQuery.data ?? []).find((r) => r.id === item.requestId);
    const instance = "instanceId" in item ? (instancesQuery.data ?? []).find((i) => i.id === item.instanceId) : undefined;
    return { key: index, name: instance?.name ?? request?.name ?? null, method: request?.method ?? null, isInstance: instance != null, nodeId: (request as RequestRow | undefined)?.nodeId };
  });

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden p-6">
      <div className={`min-h-0 overflow-y-auto ${recapRunId != null ? "shrink-0 max-h-[30%] sm:max-h-[45%]" : "flex-1"}`}>
        <div className="flex w-full flex-col gap-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-lg font-semibold">Execution lists</h1>
            <p className="text-xs text-zinc-500">
              Run suites with up to 200 users. Click a list's APIs to arrange them into an execution schema.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={importInput} type="file" accept=".json,application/json" className="hidden"
              onChange={(e) => { pickImportFile(e.target.files?.[0]); e.target.value = ""; }}
            />
            <Button size="sm" variant="outline" className="border-zinc-800" disabled={importList.isPending}
              title="Import an execution list exported from another Lightyear instance" onClick={() => importInput.current?.click()}>
              {importList.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Upload className="mr-1 h-4 w-4" />}
              Import list
            </Button>
            <Button
              size="sm"
              className="bg-violet-600 text-white hover:bg-violet-500"
              onClick={() => setCreateOpen(true)}
            >
              <Plus className="mr-1 h-4 w-4" />
              New list
            </Button>
          </div>
        </div>

        {lists.length === 0 ? (
          <div className="flex h-48 items-center justify-center rounded-md border border-dashed border-zinc-800 text-sm text-zinc-600">
            No execution lists yet — create one and select the APIs to run.
          </div>
        ) : tree == null ? (
          <div className="ly-tree flex flex-col">
            {lists.map((l) => (
              <ListCard
                key={l.id}
                list={l}
                nodeOf={nodeOf}
                depth={0}
                open={treeState.open.has(`list:${l.id}`)}
                onToggle={() => toggleList(l.id)}
                onDeleted={() => utils.lists.list.invalidate()}
                onShowRecap={(runId) => setRecapRunId(runId)}
                onRunDeleted={(runId) => setRecapRunId((open) => (open === runId ? null : open))}
              />
            ))}
          </div>
        ) : (
          <div className="ly-tree flex flex-col">
            {visibleRows.map((row) =>
              row.kind === "group" ? (
                <div key={`g:${row.key}`} className="ly-tree-node" data-open={!treeState.closed.has(row.key)}>
                  <div className="ly-tree-row" style={{ "--d": row.depth } as CSSProperties} data-type={row.type}>
                    <button type="button" className="ly-tree-caret" aria-expanded={!treeState.closed.has(row.key)}
                      aria-label={`${treeState.closed.has(row.key) ? "Expand" : "Collapse"} ${row.name}`}
                      onClick={() => toggleGroup(row.key)}>
                      <span dangerouslySetInnerHTML={{ __html: ICONS.caret }} />
                    </button>
                    <span className="ly-tree-kind" dangerouslySetInnerHTML={{ __html: ICONS[row.type] || ICONS.folder }} />
                    <span className="ly-tree-name" title={row.name}>{row.name}</span>
                    <span className="ly-tree-count">{row.count}</span>
                  </div>
                </div>
              ) : (
                <ListCard
                  key={`l:${row.list.id}`}
                  list={row.list}
                  nodeOf={nodeOf}
                  depth={row.depth}
                  open={treeState.open.has(`list:${row.list.id}`)}
                  onToggle={() => toggleList(row.list.id)}
                  onDeleted={() => utils.lists.list.invalidate()}
                  onShowRecap={(runId) => setRecapRunId(runId)}
                  onRunDeleted={(runId) => setRecapRunId((open) => (open === runId ? null : open))}
                />
              ),
            )}
          </div>
        )}
        </div>
      </div>

      {recapRunId != null && (
        <div className="mt-6 min-h-0 flex-1 w-full">
          <RunRecapPanel key={recapRunId} runId={recapRunId} onClose={() => setRecapRunId(null)} />
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className={dialogSize(createFull)}>
          <DialogHeader className="flex-row items-center gap-2 pr-8">
            <DialogTitle className="flex-1">New execution list</DialogTitle>
            <FullPageButton full={createFull} onToggle={() => setCreateFull(!createFull)} />
          </DialogHeader>
          <div className={`flex flex-col gap-3 ${createFull ? "min-h-0 flex-1" : ""}`}>
            <Input
              placeholder="List name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="bg-zinc-950"
            />
            {createStages == null ? (
              <>
                <p className="text-xs text-zinc-500">
                  Select projects, collections, folders, requests, or instances ({selected.size} selected):
                </p>
                {(requestsQuery.data ?? []).length === 0 ? (
                  <p className="rounded-md border border-zinc-800 bg-zinc-950 p-2 text-xs text-zinc-600">
                    No APIs yet — create or import requests in the Workspace first.
                  </p>
                ) : (
                  <TreePick
                    className="rounded-md border border-zinc-800 bg-zinc-950 [--pzp-height:16rem]"
                    mode="many"
                    search
                    remember="ly.list-pick.collapsed"
                    items={requestItems((requestsQuery.data ?? []) as RequestRow[], (instancesQuery.data ?? []) as RequestInstance[])}
                    value={[...selected]}
                    onChange={(ids) => setSelected(new Set(ids))}
                  />
                )}
                <RunSettingsEditor run={createRun} onChange={setCreateRun} />
                <StagesToggle checked={createStaged} onChange={setCreateStaged} />
              </>
            ) : (
              <SchemaEditor apis={pickedApis} stages={createStages} onChange={setCreateStages} run={createRun} onRunChange={setCreateRun} full={createFull} />
            )}
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                className="border-zinc-800"
                onClick={() => (createStages == null ? setCreateOpen(false) : setCreateStages(null))}
              >
                {createStages == null ? "Cancel" : "Back"}
              </Button>
              {createStages == null && !createStaged ? (
                <Button
                  className="bg-violet-600 text-white hover:bg-violet-500"
                  disabled={create.isPending || !name.trim() || selected.size === 0}
                  onClick={() => create.mutate({ name: name.trim(), items: pickedItems, plan: { stages: oneByOne(pickedApis), run: createRun } })}
                >
                  Create list
                </Button>
              ) : createStages == null ? (
                <Button
                  className="bg-violet-600 text-white hover:bg-violet-500"
                  disabled={selected.size === 0}
                  onClick={() => setCreateStages(oneByOne(pickedApis))}
                >
                  Next: stages
                </Button>
              ) : (
                <Button
                  className="bg-violet-600 text-white hover:bg-violet-500"
                  disabled={create.isPending || !name.trim() || selected.size === 0 || !cleanStages(createStages)}
                  onClick={() => {
                    const stages = cleanStages(createStages);
                    if (stages) create.mutate({ name: name.trim(), items: pickedItems, plan: { stages, run: createRun } });
                  }}
                >
                  Create list
                </Button>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
