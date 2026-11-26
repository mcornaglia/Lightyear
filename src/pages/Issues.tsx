import { useState } from "react";
import { Link } from "react-router";
import {
  AlertTriangle,
  ArrowUpRight,
  Boxes,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  Copy,
  Folder,
  Loader2,
  RotateCw,
  Send,
} from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/providers/trpc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatMs, methodClassName } from "@/lib/format";
import { useRuntime } from "@/lib/runtime";
import type { ProjectZIssueDraft } from "@/types/project-z";

type Candidate = {
  id: number;
  requestId: number | null;
  requestName: string;
  method: string;
  url: string;
  statusCode: number | null;
  latencyMs: number | null;
  error: string | null;
  responseSnippet: string | null;
  runId: number | null;
  projectName: string;
  collectionName: string;
  folderName: string;
};

function statusLabel(status: string) {
  if (status === "jira_created") return "Opened in Jira";
  if (status === "failed") return "Needs attention";
  return "In Winston";
}

function issueDraft(item: Candidate): ProjectZIssueDraft {
  const status = item.statusCode == null ? "request error" : `HTTP ${item.statusCode}`;
  return {
    source_app: "lightyear",
    source_issue_id: `run-result-${item.id}`,
    source_url: `/lightyear/metrics?request=${item.requestId ?? ""}`,
    kind: "api-failure",
    severity: item.statusCode == null || item.statusCode >= 500 ? "High" : "Medium",
    title: `${item.requestName}: ${status}`,
    context: {
      project: item.projectName,
      collection: item.collectionName,
      folder: item.folderName,
      environment: item.url,
    },
    steps: [`Send ${item.method} ${item.url}`],
    expected: "A successful 2xx response.",
    actual: [
      status,
      item.latencyMs == null ? "" : `after ${formatMs(item.latencyMs)}`,
      item.error || item.responseSnippet || "",
    ]
      .filter(Boolean)
      .join(" · "),
    data: {
      method: item.method,
      url: item.url,
      status_code: item.statusCode ?? "request error",
      latency_ms: item.latencyMs,
      run_id: item.runId,
      result_id: item.id,
    },
  };
}

function formatIssueMarkdown(item: Candidate): string {
  const status = item.statusCode == null ? "Request error" : `HTTP ${item.statusCode}`;
  const lines = [
    `## ${item.requestName}: ${status}`,
    "",
    `- **Project:** ${item.projectName}`,
    `- **Collection:** ${item.collectionName}`,
    `- **Folder:** ${item.folderName}`,
    `- **Request:** \`${item.method} ${item.url}\``,
    `- **Status:** ${status}`,
    item.latencyMs != null ? `- **Latency:** ${formatMs(item.latencyMs)}` : null,
    "",
    "### Observed output",
    "```",
    item.error || item.responseSnippet || "(no response body)",
    "```",
  ].filter((line): line is string => line !== null);
  return lines.join("\n");
}

export default function Issues() {
  const { isProjectZ } = useRuntime();
  const utils = trpc.useUtils();
  const candidates = trpc.issues.candidates.useQuery();
  const issues = trpc.integrations.issues.useQuery(undefined, {
    retry: false,
    enabled: isProjectZ,
  });
  const source = trpc.integrations.source.useQuery(undefined, {
    retry: false,
    enabled: isProjectZ,
  });
  const recordSent = trpc.integrations.recordSent.useMutation();

  const [selected, setSelected] = useState<number | null>(null);
  const [collapsedTreeNodes, setCollapsedTreeNodes] = useState<Set<string>>(() => new Set());

  const copyReport = async (item: Candidate) => {
    try {
      await navigator.clipboard.writeText(formatIssueMarkdown(item));
      toast.success("Issue report copied to clipboard");
    } catch {
      toast.error("Could not copy report to clipboard");
    }
  };

  const reportToWinston = (item: Candidate) => {
    if (!window.pzReport) {
      return toast.error("Reporting to Winston needs Project Z: open Lightyear from /lightyear.");
    }
    const draft = issueDraft(item);
    window.pzReport.open(draft, {
      onSent: async (result) => {
        await recordSent.mutateAsync({
          resultId: item.id,
          winstonIssueId: result.issue.id,
          sourceIssueId: draft.source_issue_id,
          summary: result.issue.summary,
          description: result.issue.description,
        });
        utils.integrations.issues.invalidate();
      },
    });
  };

  const sentIssues = issues.data?.sent ?? [];
  const resolvedObservations = issues.data?.resolved ?? [];
  const reportedResultIds = new Set(sentIssues.map((issue) => issue.source_issue_id));

  const candidateItems = candidates.data ?? [];
  const candidatesByProject = new Map<string, Map<string, Map<string, typeof candidateItems>>>();
  candidateItems.forEach((item) => {
    const collections =
      candidatesByProject.get(item.projectName) ??
      new Map<string, Map<string, typeof candidateItems>>();
    const folders = collections.get(item.collectionName) ?? new Map<string, typeof candidateItems>();
    const folderItems = folders.get(item.folderName) ?? [];
    folderItems.push(item);
    folders.set(item.folderName, folderItems);
    collections.set(item.collectionName, folders);
    candidatesByProject.set(item.projectName, collections);
  });

  const isTreeNodeExpanded = (key: string) => !collapsedTreeNodes.has(key);
  const toggleTreeNode = (key: string) =>
    setCollapsedTreeNodes((nodes) => {
      const next = new Set(nodes);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="h-full overflow-y-auto bg-zinc-950 p-6">
      <div className="mx-auto w-full lg:w-[75%]">
        <header className="mb-6 flex items-start justify-between gap-5">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">
              {isProjectZ ? "Report to Winston" : "Failed runs"}
            </h1>
            <p className="mt-1 max-w-2xl text-sm text-zinc-500">
              {isProjectZ
                ? "Report a failed Lightyear API observation in the shared Project Z issue format, or copy a Markdown report."
                : "Review recent non-401 failed API executions in Lightyear, inspect error details, and copy a formatted Markdown report."}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {isProjectZ && (
              <a
                href="/winston"
                className="inline-flex h-9 items-center gap-2 rounded-md border border-zinc-800 px-3 text-xs font-medium text-zinc-300 hover:bg-zinc-900"
              >
                Open Winston <ArrowUpRight className="h-3.5 w-3.5" />
              </a>
            )}
            <Button variant="outline" size="sm" onClick={() => candidates.refetch()}>
              <RotateCw className="mr-1.5 h-3.5 w-3.5" />
              Refresh
            </Button>
          </div>
        </header>

        {isProjectZ && (
          <div className="mb-5 flex items-center gap-3 border-y border-zinc-800 py-3 text-xs">
            <span
              className={`h-2 w-2 rounded-full ${
                source.isLoading ? "bg-amber-400" : source.isSuccess ? "bg-emerald-400" : "bg-red-400"
              }`}
            />
            <strong className="text-zinc-200">
              {source.isLoading
                ? "Checking Winston"
                : source.isSuccess
                  ? "Winston connected"
                  : "Winston unavailable"}
            </strong>
            <span className="text-zinc-500">
              Jira credentials and the Lightyear issue pattern live in Project Z / Winston.
            </span>
          </div>
        )}

        <div className="min-w-0 space-y-6">
          <section>
            <div className="grid gap-4 xl:grid-cols-[340px_minmax(0,1fr)]">
              <aside
                className="h-fit overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900 lg:sticky lg:top-4"
                aria-label="Failed runs hierarchy"
              >
                <div className="border-b border-zinc-800 px-3 py-2.5 text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Failing endpoints
                </div>
                <nav className="max-h-[calc(100vh-14rem)] overflow-y-auto p-2 text-sm">
                  {candidates.isLoading ? (
                    <div className="px-2 py-3 text-xs text-zinc-500">Loading observations…</div>
                  ) : candidateItems.length ? (
                    Array.from(candidatesByProject).map(([projectName, collections]) => {
                      const projectKey = `project:${projectName}`;
                      return (
                        <div key={projectKey} className="mb-1">
                          <button
                            type="button"
                            onClick={() => toggleTreeNode(projectKey)}
                            className="flex w-full items-center gap-1 rounded-md px-1.5 py-1 text-left hover:bg-zinc-800"
                          >
                            {isTreeNodeExpanded(projectKey) ? (
                              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                            )}
                            <Boxes className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                            <span className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-200">
                              {projectName}
                            </span>
                          </button>
                          {isTreeNodeExpanded(projectKey) && (
                            <div className="ml-4 border-l border-zinc-800 pl-2">
                              {Array.from(collections).map(([collectionName, folders]) => {
                                const collectionKey = `${projectKey}/collection:${collectionName}`;
                                return (
                                  <div key={collectionKey} className="mb-1">
                                    <button
                                      type="button"
                                      onClick={() => toggleTreeNode(collectionKey)}
                                      className="flex w-full items-center gap-1 rounded-md px-1.5 py-1 text-left hover:bg-zinc-800"
                                    >
                                      {isTreeNodeExpanded(collectionKey) ? (
                                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                                      ) : (
                                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                                      )}
                                      <Folder className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                                      <span className="min-w-0 flex-1 truncate text-sm text-zinc-300">
                                        {collectionName}
                                      </span>
                                    </button>
                                    {isTreeNodeExpanded(collectionKey) && (
                                      <div className="ml-3 border-l border-zinc-800 pl-2">
                                        {Array.from(folders).map(([folderName, folderItems]) => {
                                          const folderKey = `${collectionKey}/folder:${folderName}`;
                                          return (
                                            <div key={folderKey} className="mb-1">
                                              <button
                                                type="button"
                                                onClick={() => toggleTreeNode(folderKey)}
                                                className="flex w-full items-center gap-1 rounded-md px-1.5 py-1 text-left hover:bg-zinc-800"
                                              >
                                                {isTreeNodeExpanded(folderKey) ? (
                                                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                                                ) : (
                                                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                                                )}
                                                <Folder className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                                                <span className="min-w-0 flex-1 truncate text-xs text-zinc-400">
                                                  {folderName}
                                                </span>
                                              </button>
                                              {isTreeNodeExpanded(folderKey) && (
                                                <div className="ml-3 border-l border-zinc-800 pl-2">
                                                  {Array.from(
                                                    folderItems.reduce((apis, item) => {
                                                      const apiKey = `${item.requestId ?? "unknown"}:${item.method}:${item.requestName}:${item.url}`;
                                                      const apiItems = apis.get(apiKey) ?? [];
                                                      apiItems.push(item);
                                                      apis.set(apiKey, apiItems);
                                                      return apis;
                                                    }, new Map<string, typeof candidateItems>()),
                                                  ).map(([apiKey, apiItems]) => {
                                                    const latest = apiItems[0];
                                                    const reportedCount = isProjectZ
                                                      ? apiItems.filter((item) =>
                                                          reportedResultIds.has(`run-result-${item.id}`),
                                                        ).length
                                                      : 0;
                                                    return (
                                                      <button
                                                        key={apiKey}
                                                        type="button"
                                                        onClick={() => setSelected(latest.id)}
                                                        className={`flex w-full items-center gap-2 rounded px-1.5 py-1 text-left ${
                                                          selected === latest.id
                                                            ? "bg-violet-950/60 text-violet-100"
                                                            : "text-zinc-300 hover:bg-zinc-800"
                                                        }`}
                                                      >
                                                        <span
                                                          className={`shrink-0 font-mono text-[10px] ${methodClassName(latest.method)}`}
                                                        >
                                                          {latest.method}
                                                        </span>
                                                        <span className="min-w-0 flex-1 truncate text-sm">
                                                          {latest.requestName}
                                                        </span>
                                                        <span
                                                          className="shrink-0 text-[10px] text-red-400"
                                                          title="Non-401 errors"
                                                        >
                                                          {apiItems.length} err
                                                        </span>
                                                        {isProjectZ && reportedCount > 0 && (
                                                          <span
                                                            className="shrink-0 text-[10px] text-emerald-400"
                                                            title="Reported to Winston"
                                                          >
                                                            {reportedCount} sent
                                                          </span>
                                                        )}
                                                      </button>
                                                    );
                                                  })}
                                                </div>
                                              )}
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })
                  ) : (
                    <div className="px-2 py-3 text-xs text-zinc-500">No failed executions to review.</div>
                  )}
                </nav>
              </aside>

              <div className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900">
                {candidates.isLoading ? (
                  <div className="flex h-36 items-center justify-center text-sm text-zinc-500">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Loading results…
                  </div>
                ) : candidateItems.length ? (
                  selected == null ? (
                    <div className="flex h-36 flex-col items-center justify-center px-5 text-center text-sm text-zinc-500">
                      <AlertTriangle className="mb-2 h-5 w-5 text-amber-400" />
                      Select a failed endpoint from the list to inspect its response
                      {isProjectZ ? " or report it to Winston." : " or copy a bug report."}
                    </div>
                  ) : (
                    candidateItems
                      .filter((item) => item.id === selected)
                      .map((item) => (
                        <div key={item.id} className="border-b border-zinc-800 last:border-0">
                          <div className="grid w-full grid-cols-[auto_1fr_auto] items-center gap-3 px-4 py-3 text-left">
                            <span
                              className={`font-mono text-[11px] font-semibold ${methodClassName(item.method)}`}
                            >
                              {item.method}
                            </span>
                            <span className="min-w-0">
                              <strong className="block truncate text-sm text-zinc-200">
                                {item.requestName}
                              </strong>
                              <small className="block truncate text-zinc-500">{item.url}</small>
                            </span>
                            <span className="text-right">
                              <Badge variant="outline" className="border-red-500/30 text-red-400">
                                {item.statusCode ?? "ERR"}
                              </Badge>
                              <small className="mt-1 block font-mono text-zinc-500">
                                {formatMs(item.latencyMs)}
                              </small>
                            </span>
                          </div>
                          <div className="border-t border-zinc-800 bg-zinc-950 p-4">
                            {(item.error || item.responseSnippet) && (
                              <pre className="mb-3 max-h-60 overflow-auto whitespace-pre-wrap rounded-md bg-zinc-900 p-2.5 font-mono text-[11px] text-zinc-400">
                                {item.error || item.responseSnippet}
                              </pre>
                            )}
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              {item.requestId != null ? (
                                <Link
                                  to={`/metrics?request=${item.requestId}`}
                                  className="inline-flex items-center gap-1 text-xs text-violet-400 hover:underline"
                                >
                                  Open in Metrics <ArrowUpRight className="h-3.5 w-3.5" />
                                </Link>
                              ) : (
                                <span />
                              )}
                              <div className="flex items-center gap-2">
                                <Button size="sm" variant="outline" onClick={() => copyReport(item)}>
                                  <Copy className="mr-1.5 h-3.5 w-3.5" />
                                  Copy Markdown
                                </Button>
                                {isProjectZ && (
                                  <Button
                                    size="sm"
                                    onClick={() => reportToWinston(item)}
                                    className="bg-violet-600 text-white hover:bg-violet-500"
                                  >
                                    <Send className="mr-1.5 h-3.5 w-3.5" />
                                    Report to Winston
                                  </Button>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      ))
                  )
                ) : (
                  <div className="flex h-36 flex-col items-center justify-center text-sm text-zinc-500">
                    <Check className="mb-2 h-5 w-5 text-emerald-400" />
                    No failed executions to review.
                  </div>
                )}
              </div>
            </div>
          </section>

          {isProjectZ && (
            <>
              <section>
                <div className="mb-3">
                  <h2 className="text-sm font-semibold">Sent from Lightyear</h2>
                  <p className="text-xs text-zinc-500">
                    The source-filtered ledger Winston exposes to Lightyear (including legacy Cosmoman observations).
                  </p>
                </div>
                <div className="space-y-0 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900">
                  {issues.isLoading ? (
                    <div className="flex h-36 items-center justify-center text-sm text-zinc-500">
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Loading Winston issues…
                    </div>
                  ) : issues.isError ? (
                    <div className="p-5 text-sm text-red-400">
                      <AlertTriangle className="mb-2 h-4 w-4" />
                      {issues.error.message}
                    </div>
                  ) : sentIssues.length ? (
                    sentIssues.map((issue) => (
                      <article key={issue.id} className="border-b border-zinc-800 p-4 last:border-0">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <strong className="block text-sm text-zinc-200">{issue.summary}</strong>
                            <span className="mt-1 flex items-center gap-1.5 text-[11px] text-zinc-500">
                              <Clock3 className="h-3 w-3" />
                              {new Date(issue.created_at).toLocaleString()}
                            </span>
                          </div>
                          <Badge
                            variant="outline"
                            className={
                              issue.status === "jira_created"
                                ? "border-emerald-500/30 text-emerald-400"
                                : issue.status === "failed"
                                  ? "border-red-500/30 text-red-400"
                                  : "border-amber-500/30 text-amber-400"
                            }
                          >
                            {statusLabel(issue.status)}
                          </Badge>
                        </div>
                        <div className="mt-3 flex items-center justify-between text-xs">
                          <span className="font-mono text-zinc-600">{issue.source_issue_id}</span>
                          {issue.jira_url ? (
                            <a
                              href={issue.jira_url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-emerald-400 hover:underline"
                            >
                              {issue.jira_key} <ArrowUpRight className="inline h-3 w-3" />
                            </a>
                          ) : (
                            <a href="/winston" className="text-zinc-400 hover:text-zinc-200">
                              Review in Winston →
                            </a>
                          )}
                        </div>
                      </article>
                    ))
                  ) : (
                    <div className="flex h-36 items-center justify-center px-5 text-center text-sm text-zinc-500">
                      Nothing has been sent from Lightyear yet.
                    </div>
                  )}
                </div>
              </section>

              <section>
                <div className="mb-3">
                  <h2 className="text-sm font-semibold">Resolved from Lightyear</h2>
                  <p className="text-xs text-zinc-500">
                    Observations whose Winston issue was removed.
                  </p>
                </div>
                <div className="space-y-0 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900">
                  {issues.isLoading ? (
                    <div className="flex h-36 items-center justify-center text-sm text-zinc-500">
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Checking observations…
                    </div>
                  ) : issues.isError ? (
                    <div className="p-5 text-sm text-red-400">
                      <AlertTriangle className="mb-2 h-4 w-4" />
                      {issues.error.message}
                    </div>
                  ) : resolvedObservations.length ? (
                    resolvedObservations.map((observation) => (
                      <article
                        key={observation.id}
                        className="border-b border-zinc-800 p-4 last:border-0"
                      >
                        <strong className="block text-sm text-zinc-200">{observation.summary}</strong>
                        <span className="mt-1 flex items-center gap-1.5 text-[11px] text-zinc-500">
                          <Clock3 className="h-3 w-3" />
                          Resolved {new Date(observation.resolvedAt!).toLocaleString()}
                        </span>
                        <div className="mt-3 text-xs text-zinc-500">{observation.sourceIssueId}</div>
                      </article>
                    ))
                  ) : (
                    <div className="flex h-36 items-center justify-center px-5 text-center text-sm text-zinc-500">
                      No resolved Lightyear observations.
                    </div>
                  )}
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
