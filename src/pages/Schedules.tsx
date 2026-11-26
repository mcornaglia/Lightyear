import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Eye, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/providers/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatMs, methodClassName } from "@/lib/format";
import { TreeSelect } from "@/components/tree-pick";
import { requestItems } from "@/lib/request-items";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

type ScheduleRow = {
  id: number;
  name: string;
  targetType: string;
  targetId: number;
  intervalSec: number;
  enabled: boolean;
  lastRunAt: Date | string | null;
  nextRunAt: Date | string | null;
};

type ScheduleList = {
  id: number;
  name: string;
  items: Array<{
    itemId: number;
    name: string | null;
    method: string | null;
    url: string | null;
    isInstance: boolean;
  }>;
};

function formatJson(value: string | null | undefined, empty: string) {
  if (!value) return empty;
  try {
    return JSON.stringify(JSON.parse(value), null, 2);
  } catch {
    return value;
  }
}

function ScheduleDetails({
  schedule,
  list,
  onClose,
}: {
  schedule: ScheduleRow;
  list?: ScheduleList;
  onClose: () => void;
}) {
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null);
  const previousLatestRunId = useRef<number | null>(null);
  const historyQuery = trpc.runs.list.useQuery(
    { scheduleId: schedule.id, limit: 25 },
    { refetchInterval: 10000 },
  );
  const runQuery = trpc.runs.get.useQuery(
    { runId: selectedRunId ?? 0 },
    {
      enabled: selectedRunId != null,
      refetchInterval: selectedRunId != null ? 2000 : false,
    },
  );

  const latestRunId = historyQuery.data?.[0]?.id ?? null;

  useEffect(() => {
    if (
      latestRunId != null &&
      (selectedRunId == null || selectedRunId === previousLatestRunId.current)
    ) {
      setSelectedRunId(latestRunId);
    }
    previousLatestRunId.current = latestRunId;
  }, [latestRunId, selectedRunId]);

  const selectedRun = runQuery.data;
  const targetLabel = schedule.targetType === "execList" ? "Execution list" : schedule.targetType;

  return (
    <Card className="relative mt-4 border-zinc-800 bg-zinc-900">
      <CardHeader className="space-y-0 pr-12">
        <div>
          <CardTitle className="text-sm">{schedule.name}</CardTitle>
          <p className="mt-1 text-xs text-zinc-500">
            Inspect the schedule, recalled APIs, and the last 25 executions.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close schedule details"
          className="absolute right-4 top-4 rounded-md p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
        >
          <X className="h-4 w-4" />
        </button>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-4 md:grid-cols-2">
          <section className="rounded-md border border-zinc-800 bg-zinc-950 p-3">
            <h3 className="mb-3 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Settings
            </h3>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-xs">
              <dt className="text-zinc-500">Status</dt>
              <dd className={schedule.enabled ? "text-emerald-400" : "text-zinc-400"}>
                {schedule.enabled ? "Enabled" : "Disabled"}
              </dd>
              <dt className="text-zinc-500">Target</dt>
              <dd className="text-zinc-200">{targetLabel}</dd>
              <dt className="text-zinc-500">First / next run</dt>
              <dd className="text-zinc-200">
                {schedule.nextRunAt ? new Date(schedule.nextRunAt).toLocaleString() : "—"}
              </dd>
              <dt className="text-zinc-500">Repeats</dt>
              <dd className="text-zinc-200">Every {schedule.intervalSec}s</dd>
              <dt className="text-zinc-500">Last run</dt>
              <dd className="text-zinc-200">
                {schedule.lastRunAt ? new Date(schedule.lastRunAt).toLocaleString() : "—"}
              </dd>
            </dl>
          </section>

          <section className="rounded-md border border-zinc-800 bg-zinc-950 p-3">
            <h3 className="mb-3 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              APIs recalled
            </h3>
            {list ? (
              <div className="flex max-h-64 flex-col gap-1.5 overflow-y-auto pr-1">
                {list.items.map((item) => (
                  <div key={item.itemId} className="rounded border border-zinc-800 px-2 py-1.5">
                    <div className="flex items-center gap-2 text-xs">
                      <span className={`font-mono ${methodClassName(item.method ?? "GET")}`}>
                        {item.method ?? "API"}
                      </span>
                      <span className="truncate text-zinc-200">{item.name ?? "Deleted request"}</span>
                    </div>
                    {item.url && <p className="mt-1 truncate font-mono text-[10px] text-zinc-600">{item.url}</p>}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-zinc-600">This legacy schedule does not reference an execution list.</p>
            )}
          </section>
        </div>

        <section className="min-w-0 rounded-md border border-zinc-800 bg-zinc-950 p-3">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Last 25 executions
            </h3>
            <span className="text-[11px] text-zinc-600">Select a run to inspect every API call</span>
          </div>
          {historyQuery.isLoading ? (
            <div className="flex items-center gap-2 py-6 text-xs text-zinc-500">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading execution history…
            </div>
          ) : (historyQuery.data ?? []).length === 0 ? (
            <p className="py-6 text-center text-xs text-zinc-600">No executions recorded for this schedule yet.</p>
          ) : (
            <div className="grid min-h-0 gap-3 xl:grid-cols-[minmax(13rem,0.45fr)_minmax(0,1fr)]">
              <div className="flex max-h-[34rem] flex-col gap-1 overflow-y-auto pr-1">
                {(historyQuery.data ?? []).map((run) => {
                  const failed = run.failCount + run.errorCount;
                  return (
                    <button
                      key={run.id}
                      type="button"
                      onClick={() => setSelectedRunId(run.id)}
                      className={`rounded-md border px-2.5 py-2 text-left text-xs ${
                        selectedRunId === run.id
                          ? "border-violet-500/50 bg-violet-500/10"
                          : "border-zinc-800 hover:bg-zinc-900"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-zinc-300">{new Date(run.startedAt).toLocaleString()}</span>
                        <span className={run.finishedAt ? "text-zinc-600" : "text-sky-400"}>
                          {run.finishedAt ? "finished" : "running"}
                        </span>
                      </div>
                      <div className="mt-1 flex gap-2 text-[10px]">
                        <span className="text-emerald-400">{run.okCount} ok</span>
                        <span className={failed ? "text-red-400" : "text-zinc-600"}>{failed} failed</span>
                        <span className="text-zinc-600">{run.total} calls</span>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="min-w-0">
                {!selectedRun ? (
                  <div className="py-6 text-center text-xs text-zinc-600">Select an execution.</div>
                ) : (
                  <div className="flex max-h-[34rem] flex-col gap-2 overflow-y-auto pr-1">
                    <div className="mb-1 flex flex-wrap items-center gap-2 text-xs">
                      <Badge variant="outline" className="border-zinc-700 text-zinc-300">
                        {selectedRun.results.length} API outputs
                      </Badge>
                      <span className="text-emerald-400">{selectedRun.run.okCount} successful</span>
                      <span className="text-zinc-500">{formatMs(selectedRun.run.finishedAt ? new Date(selectedRun.run.finishedAt).getTime() - new Date(selectedRun.run.startedAt).getTime() : 0)}</span>
                    </div>
                    {selectedRun.results.map((result) => (
                      <details
                        key={result.id}
                        className="group rounded-md border border-zinc-800 bg-zinc-900"
                        open={result.statusCode == null || result.statusCode >= 400}
                      >
                        <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-xs">
                          <ChevronDown className="h-3.5 w-3.5 text-zinc-600 transition-transform group-open:rotate-180" />
                          <span className={`font-mono ${methodClassName(result.method)}`}>{result.method}</span>
                          <span className="min-w-0 flex-1 truncate text-zinc-200">{result.requestName}</span>
                          <span className={result.statusCode != null && result.statusCode < 400 ? "text-emerald-400" : "text-red-400"}>
                            {result.statusCode ?? "error"}
                          </span>
                        </summary>
                        <div className="border-t border-zinc-800 px-3 py-3">
                          <p className="mb-3 break-all font-mono text-[10px] text-zinc-500">{result.url}</p>
                          {result.error && <p className="mb-3 rounded border border-red-500/20 bg-red-500/5 p-2 text-xs text-red-300">{result.error}</p>}
                          <div className="grid gap-3 lg:grid-cols-2">
                            <div className="min-w-0">
                              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Request headers</p>
                              <pre className="max-h-32 overflow-auto rounded bg-zinc-950 p-2 font-mono text-[10px] leading-relaxed text-zinc-300">{formatJson(result.requestHeaders, "No headers captured.")}</pre>
                            </div>
                            <div className="min-w-0">
                              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Request body</p>
                              <pre className="max-h-32 overflow-auto rounded bg-zinc-950 p-2 font-mono text-[10px] leading-relaxed text-zinc-300">{formatJson(result.requestBody, "No body sent.")}</pre>
                            </div>
                            <div className="min-w-0">
                              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Response headers</p>
                              <pre className="max-h-32 overflow-auto rounded bg-zinc-950 p-2 font-mono text-[10px] leading-relaxed text-zinc-300">{formatJson(result.responseHeaders, "No headers captured.")}</pre>
                            </div>
                            <div className="min-w-0">
                              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Response body · {result.responseSize} B · {formatMs(result.latencyMs)}</p>
                              <pre className="max-h-32 overflow-auto rounded bg-zinc-950 p-2 font-mono text-[10px] leading-relaxed text-zinc-300">{formatJson(result.responseSnippet, "No response body captured.")}</pre>
                            </div>
                          </div>
                        </div>
                      </details>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </CardContent>
    </Card>
  );
}

export default function Schedules() {
  const utils = trpc.useUtils();
  const schedulesQuery = trpc.schedules.list.useQuery(undefined, {
    refetchInterval: 10000,
  });
  const collectionsQuery = trpc.collections.list.useQuery();
  const requestsQuery = trpc.requests.listAll.useQuery();
  const listsQuery = trpc.lists.list.useQuery();
  const [selectedScheduleId, setSelectedScheduleId] = useState<number | null>(null);
  const [editingScheduleId, setEditingScheduleId] = useState<number | null>(null);

  const [name, setName] = useState("");
  const [targetType, setTargetType] = useState<
    "collection" | "request" | "execList"
  >("execList");
  const [targetId, setTargetId] = useState<string>("");
  const [intervalSec, setIntervalSec] = useState(60);
  const [scheduledAt, setScheduledAt] = useState(() => {
    const date = new Date(Date.now() + 5 * 60 * 1000);
    const pad = (value: number) => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
      date.getDate(),
    )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  });

  const startEditing = (schedule: ScheduleRow) => {
    setEditingScheduleId(schedule.id);
    setSelectedScheduleId(schedule.id);
    setName(schedule.name);
    setTargetType(schedule.targetType as "collection" | "request" | "execList");
    setTargetId(String(schedule.targetId));
    setIntervalSec(schedule.intervalSec);
  };

  const cancelEditing = () => {
    setEditingScheduleId(null);
    setName("");
    setTargetId("");
  };

  const targetOptions = useMemo(
    () => (listsQuery.data ?? []).map((list) => ({ id: list.id, label: `${list.name} · ${list.items.length} APIs` })),
    [listsQuery.data],
  );

  const targetName = (type: string, id: number) => {
    if (type === "execList") {
      return listsQuery.data?.find((list) => list.id === id)?.name ?? `#${id}`;
    }
    if (type === "collection") {
      return (
        collectionsQuery.data?.find((c) => c.id === id)?.name ?? `#${id}`
      );
    }
    const r = requestsQuery.data?.find((x) => x.id === id);
    return r ? `${r.method} ${r.name}` : `#${id}`;
  };

  const targetLabel = (type: string) =>
    type === "execList" ? "execution list" : type;

  const invalidate = () => utils.schedules.list.invalidate();

  const create = trpc.schedules.create.useMutation({
    onSuccess: () => {
      invalidate();
      setName("");
      setTargetId("");
      setEditingScheduleId(null);
      toast.success("Schedule created");
    },
    onError: (e) => toast.error(e.message),
  });
  const update = trpc.schedules.update.useMutation({
    onSuccess: () => {
      invalidate();
      cancelEditing();
      toast.success("Schedule updated");
    },
    onError: (e) => toast.error(e.message),
  });
  const setEnabled = trpc.schedules.setEnabled.useMutation({
    onSuccess: invalidate,
  });
  const del = trpc.schedules.delete.useMutation({ onSuccess: invalidate });
  const selectedSchedule = (schedulesQuery.data ?? []).find(
    (schedule) => schedule.id === selectedScheduleId,
  ) as ScheduleRow | undefined;
  const selectedList = selectedSchedule?.targetType === "execList"
    ? (listsQuery.data ?? []).find((list) => list.id === selectedSchedule.targetId) as ScheduleList | undefined
    : undefined;

  return (
    <div className="h-full overflow-y-auto p-6">
      <h1 className="mb-1 text-lg font-semibold">Schedules</h1>
      <p className="mb-5 text-sm text-zinc-500">
        Run an execution list, request, or collection on a schedule while the
        app is running.
      </p>

      <Card className="mb-4 border-zinc-800 bg-zinc-900">
        <CardHeader>
          <CardTitle className="text-sm">
            {editingScheduleId == null ? "New schedule" : "Edit schedule"}
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-2">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Schedule name"
            className="h-8 w-52 bg-zinc-900"
          />
          <Select
            value={targetType}
            onValueChange={(v) => {
              setTargetType(v as "collection" | "request" | "execList");
              setTargetId("");
            }}
          >
            <SelectTrigger className="h-8 w-36 bg-zinc-900">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="execList">Execution list</SelectItem>
              <SelectItem value="collection">Collection</SelectItem>
              <SelectItem value="request">Request</SelectItem>
            </SelectContent>
          </Select>
          {targetType === "execList" ? (
            <Select value={targetId} onValueChange={setTargetId}>
              <SelectTrigger className="h-8 w-56 bg-zinc-900">
                <SelectValue placeholder="Select target…" />
              </SelectTrigger>
              <SelectContent>
                {targetOptions.map((o) => (
                  <SelectItem key={o.id} value={String(o.id)}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : targetType === "collection" ? (
            <TreeSelect
              className="w-56"
              placeholder="Select target…"
              label={targetId ? targetName("collection", Number(targetId)) : ""}
              mode="node"
              nodeTypes={["collection", "view"]}
              remember="ly.schedule-pick.collapsed"
              value={[collectionsQuery.data?.find((c) => String(c.id) === targetId)?.nodeId ?? ""].filter(Boolean)}
              onChange={([nodeId]) => setTargetId(String(collectionsQuery.data?.find((c) => nodeId && c.nodeId === nodeId)?.id ?? ""))}
            />
          ) : (
            <TreeSelect
              className="w-56"
              placeholder="Select target…"
              label={targetId ? targetName("request", Number(targetId)) : ""}
              remember="ly.schedule-pick.collapsed"
              items={requestItems(requestsQuery.data ?? [])}
              value={targetId ? [`request:${targetId}`] : []}
              onChange={([id]) => setTargetId(id ? id.replace("request:", "") : "")}
            />
          )}
          <div className="flex items-center gap-1.5 text-xs text-zinc-500">
            first run
            <Input
              type="datetime-local"
              value={scheduledAt}
              min={new Date().toISOString().slice(0, 16)}
              onChange={(e) => setScheduledAt(e.target.value)}
              className="h-8 w-52 bg-zinc-900 text-zinc-200"
            />
          </div>
          <div className="flex items-center gap-1.5 text-xs text-zinc-500">
            repeat every
            <Input
              type="number"
              min={10}
              value={intervalSec}
              onChange={(e) => setIntervalSec(Number(e.target.value) || 60)}
              className="h-8 w-24 bg-zinc-900"
            />
            seconds
          </div>
          <Button
            size="sm"
            className="bg-violet-600 text-white hover:bg-violet-500"
            disabled={
              !name.trim() ||
              !targetId ||
              (editingScheduleId == null && !scheduledAt) ||
              create.isPending ||
              update.isPending
            }
            onClick={() => {
              if (editingScheduleId != null) {
                update.mutate({
                  id: editingScheduleId,
                  name: name.trim(),
                  targetType,
                  targetId: Number(targetId),
                  intervalSec,
                });
                return;
              }
              create.mutate({
                name: name.trim(),
                targetType,
                targetId: Number(targetId),
                intervalSec,
                scheduledAt: new Date(scheduledAt).toISOString(),
              });
            }}
          >
            {editingScheduleId == null ? (
              <Plus className="mr-1 h-4 w-4" />
            ) : (
              <Pencil className="mr-1 h-4 w-4" />
            )}
            {editingScheduleId == null ? "Add" : "Save changes"}
          </Button>
          {editingScheduleId != null && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="border-zinc-800"
              onClick={cancelEditing}
            >
              Cancel
            </Button>
          )}
        </CardContent>
      </Card>

      <Card className="border-zinc-800 bg-zinc-900">
        <CardContent className="pt-4">
          <Table>
            <TableHeader>
              <TableRow className="border-zinc-800">
                <TableHead>Enabled</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Target</TableHead>
                <TableHead className="text-right">Interval</TableHead>
                <TableHead>Last run</TableHead>
                <TableHead>Next run</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {(schedulesQuery.data ?? []).map((s) => (
                <TableRow key={s.id} className="border-zinc-800">
                  <TableCell>
                    <Switch
                      checked={s.enabled}
                      onCheckedChange={(checked) =>
                        setEnabled.mutate({ id: s.id, enabled: checked })
                      }
                    />
                  </TableCell>
                  <TableCell className="font-medium">
                    <button
                      type="button"
                      className="text-left hover:text-violet-400"
                      onClick={() => setSelectedScheduleId(s.id)}
                      title="Open schedule details"
                    >
                      {s.name}
                    </button>
                  </TableCell>
                  <TableCell className="text-zinc-400">
                    <span className="mr-1 text-[10px] uppercase text-zinc-600">
                      {targetLabel(s.targetType)}
                    </span>
                    {targetName(s.targetType, s.targetId)}
                  </TableCell>
                  <TableCell className="text-right">
                    {s.intervalSec}s
                  </TableCell>
                  <TableCell className="text-zinc-400">
                    {s.lastRunAt
                      ? new Date(s.lastRunAt).toLocaleTimeString()
                      : "—"}
                  </TableCell>
                  <TableCell className="text-zinc-400">
                    {s.enabled && s.nextRunAt
                      ? new Date(s.nextRunAt).toLocaleString()
                      : "—"}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="mr-2 h-7 border-zinc-800 px-2 text-xs"
                      onClick={() => startEditing(s as ScheduleRow)}
                    >
                      <Pencil className="mr-1 h-3.5 w-3.5" />
                      Edit
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="mr-2 h-7 border-zinc-800 px-2 text-xs"
                      onClick={() => setSelectedScheduleId(s.id)}
                    >
                      <Eye className="mr-1 h-3.5 w-3.5" />
                      Open
                    </Button>
                    <button
                      type="button"
                      className="text-zinc-500 hover:text-red-400"
                      onClick={() => del.mutate({ id: s.id })}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </TableCell>
                </TableRow>
              ))}
              {(schedulesQuery.data ?? []).length === 0 && (
                <TableRow className="border-zinc-800">
                  <TableCell
                    colSpan={7}
                    className="py-8 text-center text-zinc-600"
                  >
                    No schedules yet.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      {selectedSchedule && (
        <ScheduleDetails
          key={selectedSchedule.id}
          schedule={selectedSchedule}
          list={selectedList}
          onClose={() => setSelectedScheduleId(null)}
        />
      )}
    </div>
  );
}
