import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import {
  AppWindow,
  BarChart3,
  Boxes,
  Braces,
  Briefcase,
  Check,
  ChevronDown,
  ChevronRight,
  CodeXml,
  Copy,
  CopyPlus,
  Download,
  Flag,
  Folder,
  GitBranch,
  Hash,
  History,
  KeyRound,
  Loader2,
  LockKeyhole,
  Pencil,
  Play,
  Plus,
  Radio,
  Send,
  ShieldAlert,
  Terminal,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { NODE_TYPES, canContain, pathOf, type NodeType, type TreeNode } from "../../shared/tree";
import {
  PROJECT_Z_APPS,
  assetUrl,
  loadSharedProjectZItems,
  setShowOthers,
  sharedItemUrl,
  showOthers,
  useRuntime,
  type SharedItem,
} from "@/lib/runtime";
import { TreeSelect } from "@/components/tree-pick";
import { trpc } from "@/providers/trpc";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NamePromptDialog, ConfirmDialog } from "@/components/dialogs";
import {
  AuthConfigDialog,
  type AuthConfigValues,
} from "@/components/auth-dialog";
import { VirtualUsersDialog } from "@/components/virtual-users-dialog";
import { ProjectVariablesDialog } from "@/components/project-variables-dialog";
import { MultipartBodyEditor } from "@/components/multipart-body-editor";
import { VariableField } from "@/components/variable-field";
import { PayloadInstanceDialog } from "@/components/payload-instance-dialog";
import { InstancePayloadLens } from "@/components/instance-payload-lens";
import { editorRevision } from "@/lib/request-items";
import { sessionHealth, type SessionHealth } from "@/lib/browserAuth";
import { recordedCallAsCurl, type CurlShell } from "@/lib/history-curl";
import { ENVIRONMENT_COLOR, effectiveProjectVariables, environmentStyle, parseProjectEnvironments, projectAuthOf } from "@/lib/projectVariables";
import {
  AsymptoteControls,
  ChartZoomSelection,
  renderTimeAsymptoteLines,
  useGlobalTimeAsymptote,
  useTimeViewport,
  useTimeAsymptote,
} from "@/components/metrics-widgets";
import { SplitPane } from "@/components/split-pane";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  formatBytes,
  formatMs,
  methodClassName,
  prettyBody,
  statusClassName,
} from "@/lib/format";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip as RTooltip,
} from "recharts";

const METHODS = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
  "WS",
] as const;
type Method = (typeof METHODS)[number];

type HeaderEntry = { key: string; value: string; enabled: boolean };

type EditorState = {
  name: string;
  method: Method;
  url: string;
  headers: HeaderEntry[];
  body: string;
  bodyType: "none" | "json" | "text" | "form" | "multipart";
  authType: "inherit" | "none" | "basic" | "bearer" | "entra" | "session" | "browser";
  bearerToken: string;
  basicUsername: string;
  basicPassword: string;
  authScope: string;
  timeoutMs: number;
  folderId: number | null;
  wsMatch: string;
  wsListenUrl: string;
  wsListenMessage: string;
  wsTokenInUrl: boolean;
  wsSignalR: boolean;
};

type ResponseOutcome = {
  statusCode: number | null;
  latencyMs: number;
  responseSize: number;
  error: string | null;
  responseSnippet: string | null;
  responseHeaders: Record<string, string> | null;
};

function executionTargetKey(requestId: number, instanceId?: number | null) {
  return instanceId == null ? `request:${requestId}` : `instance:${instanceId}`;
}

const emptyEditor: EditorState = {
  name: "New request",
  method: "GET",
  url: "",
  headers: [],
  body: "",
  bodyType: "none",
  authType: "inherit",
  bearerToken: "",
  basicUsername: "",
  basicPassword: "",
  authScope: "",
  timeoutMs: 0,
  folderId: null,
  wsMatch: "",
  wsListenUrl: "",
  wsListenMessage: "",
  wsTokenInUrl: false,
  wsSignalR: false,
};


function requestNameFromCurl(command: string) {
  const match = command.match(/https?:\/\/[^\s'"\\]+/i);
  if (!match) return "";
  try {
    const url = new URL(match[0]);
    const pathSegments = url.pathname.split("/").filter(Boolean);
    return decodeURIComponent(pathSegments.at(-1) ?? "") || url.hostname;
  } catch {
    return "";
  }
}

function parseHeaders(raw: string): HeaderEntry[] {
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
  } catch {
    /* ignore */
  }
  return [];
}

const SESSION_BADGE: Record<SessionHealth["level"], string> = {
  ok: "bg-emerald-400",
  session: "bg-sky-400",
  soon: "bg-amber-400 animate-pulse",
  expired: "bg-red-500",
  signedOut: "bg-red-500",
};

export default function Workspace() {
  const utils = trpc.useUtils();
  const collectionsQuery = trpc.collections.list.useQuery();
  const requestsQuery = trpc.requests.listAll.useQuery();
  const instancesQuery = trpc.requestInstances.listAll.useQuery();
  const foldersQuery = trpc.folders.list.useQuery();
  const projectsQuery = trpc.projects.list.useQuery();
  const browserSessionsQuery = trpc.browserAuth.overview.useQuery(undefined, { refetchInterval: 60_000 });
  const { isProjectZ } = useRuntime();
  // Hierarchy: local tree.json standalone, or Project Z shared tree when hosted.
  const treeQuery = trpc.tree.sync.useQuery(undefined, { retry: false });
  const sharedItemsQuery = useQuery({
    queryKey: ["platform-items"],
    queryFn: loadSharedProjectZItems,
    enabled: isProjectZ,
  });
  const activeExecutionsQuery = trpc.runs.active.useQuery(undefined, {
    refetchInterval: 1_000,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });
  const navigate = useNavigate();

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [selectedInstanceId, setSelectedInstanceId] = useState<number | null>(
    null,
  );
  const requestLatencyAsymptote = useTimeAsymptote(selectedId);
  const globalAsymptote = useGlobalTimeAsymptote();
  const [editor, setEditor] = useState<EditorState>(emptyEditor);
  const [editorTab, setEditorTab] = useState("headers");
  const [expandedNodes, setExpandedNodes] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem("aw.tree.nodes") || "[]"));
    } catch {
      return new Set();
    }
  });

  // Keep the expanded tree state across sessions.
  useEffect(() => {
    try {
      localStorage.setItem("aw.tree.nodes", JSON.stringify([...expandedNodes]));
    } catch {
      /* ignore */
    }
  }, [expandedNodes]);
  // Ctrl/Shift+click selection in the tree: keys are "node:<id>", "request:<id>" and "instance:<id>".
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const pickAnchor = useRef<string | null>(null);
  const [responsesByTarget, setResponsesByTarget] = useState<
    Record<string, ResponseOutcome>
  >({});
  const [localRunningTargets, setLocalRunningTargets] = useState<Set<string>>(
    () => new Set(),
  );
  const [expandedHistoryRunId, setExpandedHistoryRunId] = useState<
    number | null
  >(null);
  const [historyCurlShell, setHistoryCurlShell] = useState<CurlShell>("bash");
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importProjectId, setImportProjectId] = useState<string>("none");
  // Deep link: /?curl=<urlencoded> opens the "From cURL" dialog pre-filled.
  const [curlDeepLink] = useState(() => {
    const curl = new URLSearchParams(window.location.search).get("curl");
    if (curl) window.history.replaceState(null, "", window.location.pathname);
    return curl || null;
  });
  // Deep link: /?request=<id> opens that request directly.
  const [requestDeepLink, setRequestDeepLink] = useState(() => {
    const id = Number(new URLSearchParams(window.location.search).get("request"));
    if (id) window.history.replaceState(null, "", window.location.pathname);
    return id || null;
  });
  const [curlOpen, setCurlOpen] = useState(curlDeepLink != null);
  const [curlText, setCurlText] = useState(curlDeepLink ?? "");
  const [curlName, setCurlName] = useState(() =>
    curlDeepLink ? requestNameFromCurl(curlDeepLink) : "",
  );
  const [curlNameEdited, setCurlNameEdited] = useState(false);
  const [curlCollectionId, setCurlCollectionId] = useState<string>("");
  const [curlFolderId, setCurlFolderId] = useState<number | null>(null);
  const [curlInstanceRequest, setCurlInstanceRequest] = useState<{
    id: number;
    name: string;
  } | null>(null);
  const [payloadInstanceRequest, setPayloadInstanceRequest] = useState<{
    id: number;
    name: string;
    body: string | null;
    bodyType: string;
  } | null>(null);

  // App-styled replacement for window.prompt()
  const [nameDialog, setNameDialog] = useState<{
    title: string;
    description?: string;
    label: string;
    placeholder?: string;
    initial?: string;
    submitLabel?: string;
    onSubmit: (value: string) => void;
  } | null>(null);
  // Bumped on every open so NamePromptDialog remounts with a fresh initial value.
  const [nameDialogNonce, setNameDialogNonce] = useState(0);
  // App-styled replacement for window.confirm()
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    description?: string;
    confirmLabel?: string;
    onConfirm: () => void;
  } | null>(null);

  // Auth config editor for a project / collection / folder
  const [authDialog, setAuthDialog] = useState<{
    kind: "project" | "collection" | "folder";
    id: number;
    name: string;
    /** Projects only: the environment whose own auth is edited (null: the project's default). */
    environment: string | null;
  } | null>(null);
  // Bumped on every open so AuthConfigDialog remounts with fresh values.
  const [authDialogNonce, setAuthDialogNonce] = useState(0);
  const [virtualUsersProject, setVirtualUsersProject] = useState<{
    id: number;
    name: string;
  } | null>(null);
  const [variablesProject, setVariablesProject] = useState<{
    id: number;
    name: string;
    variables: string;
    environments: string;
    activeEnvironment: string | null;
    openEnvironment?: string | null;
  } | null>(null);

  // Drag & drop state
  const [dragItem, setDragItem] = useState<
    { kind: "request"; id: number } | { kind: "node"; id: string } | null
  >(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const projectsData = projectsQuery.data ?? [];
  const treeNodesList = (treeQuery.data?.nodes ?? []) as TreeNode[];
  const nodeById = useMemo(
    () => new Map(treeNodesList.map((node) => [node.id, node])),
    [treeNodesList],
  );
  const requestsByNode = useMemo(() => {
    const map = new Map<string, NonNullable<typeof requestsQuery.data>>();
    for (const r of requestsQuery.data ?? []) {
      if (!r.nodeId) continue;
      const list = map.get(r.nodeId) ?? [];
      list.push(r);
      map.set(r.nodeId, list);
    }
    return map;
  }, [requestsQuery.data]);
  const [othersOn, setOthersOn] = useState(showOthers);
  const sharedByNode = useMemo(() => {
    const map = new Map<string, SharedItem[]>();
    if (isProjectZ && othersOn) {
      for (const item of sharedItemsQuery.data ?? []) {
        if (item.nodeId) map.set(item.nodeId, [...(map.get(item.nodeId) ?? []), item]);
      }
    }
    return map;
  }, [sharedItemsQuery.data, othersOn, isProjectZ]);
  useEffect(() => {
    const req = requestDeepLink != null && requestsQuery.data?.find((r) => r.id === requestDeepLink);
    if (!req || !treeQuery.data) return;
    setRequestDeepLink(null);
    setSelectedId(req.id);
    setSelectedInstanceId(null);
    if (req.nodeId) setExpandedNodes((prev) => new Set([...prev, ...pathOf(treeNodesList, req.nodeId!).map((n) => n.id)]));
  }, [requestDeepLink, requestsQuery.data, treeQuery.data, treeNodesList]);
  const unfiledRequests = (requestsQuery.data ?? []).filter(
    (r) => !r.nodeId || !nodeById.has(r.nodeId),
  );
  const projectRowByNode = new Map(
    projectsData.filter((p) => p.nodeId).map((p) => [p.nodeId!, p]),
  );
  const collectionRowByNode = new Map(
    (collectionsQuery.data ?? []).filter((c) => c.nodeId).map((c) => [c.nodeId!, c]),
  );
  const folderRowByNode = new Map(
    (foldersQuery.data ?? []).filter((f) => f.nodeId).map((f) => [f.nodeId!, f]),
  );

  const runningTargets = useMemo(() => {
    const targets = new Set(localRunningTargets);
    for (const target of activeExecutionsQuery.data ?? []) {
      targets.add(executionTargetKey(target.requestId, target.instanceId));
    }
    return targets;
  }, [activeExecutionsQuery.data, localRunningTargets]);

  const selectedRequest = (requestsQuery.data ?? []).find(
    (r) => r.id === selectedId,
  );
  const selectedInstance = (instancesQuery.data ?? []).find(
    (instance) => instance.id === selectedInstanceId,
  );
  const selectedCollection = (collectionsQuery.data ?? []).find(
    (collection) => collection.id === selectedRequest?.collectionId,
  );
  const selectedProject = projectsData.find(
    (project) => project.id === selectedCollection?.projectId,
  );
  const projectVariables = useMemo(
    () => effectiveProjectVariables(selectedProject),
    [selectedProject],
  );
  const projectEnvironments = useMemo(
    () => parseProjectEnvironments(selectedProject?.environments),
    [selectedProject?.environments],
  );
  const selectedTargetKey =
    selectedId == null
      ? null
      : executionTargetKey(selectedId, selectedInstanceId);
  const selectedTargetIsRunning =
    selectedTargetKey != null && runningTargets.has(selectedTargetKey);
  const lastResponse =
    selectedTargetKey == null
      ? null
      : (responsesByTarget[selectedTargetKey] ?? null);
  // Socket messages of a WS request, or of an HTTP request listening on a socket.
  const socketLog = useMemo(() => {
    const raw = lastResponse?.responseHeaders?.["ws-message-log"];
    if (!raw) return null;
    try {
      return JSON.parse(raw) as Array<{ atMs: number; data: string }>;
    } catch {
      return null;
    }
  }, [lastResponse]);

  const instancesByRequest = useMemo(() => {
    const map = new Map<number, NonNullable<typeof instancesQuery.data>>();
    for (const instance of instancesQuery.data ?? []) {
      const list = map.get(instance.requestId) ?? [];
      list.push(instance);
      map.set(instance.requestId, list);
    }
    return map;
  }, [instancesQuery.data]);

  const requestMetricsQuery = trpc.metrics.forRequest.useQuery(
    {
      requestId: selectedId ?? 0,
      instanceId: selectedInstanceId ?? undefined,
    },
    { enabled: selectedId != null },
  );
  const chartData = useMemo(
    () =>
      [...(requestMetricsQuery.data?.history ?? [])]
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((r) => ({
          t: r.createdAt.getTime(),
          latencyMs: r.latencyMs,
          statusCode: r.statusCode,
        })),
    [requestMetricsQuery.data?.history],
  );
  const chartViewport = useTimeViewport(chartData);

  useEffect(() => {
    if (!selectedRequest) return;
    setEditor({
      name: selectedInstance ? selectedInstance.name : selectedRequest.name,
      method: selectedRequest.method,
      url: selectedInstance ? selectedInstance.url : selectedRequest.url,
      headers: parseHeaders(selectedRequest.headers),
      body: selectedInstance
        ? (selectedInstance.body ?? "")
        : (selectedRequest.body ?? ""),
      bodyType: selectedInstance
        ? selectedInstance.bodyType
        : selectedRequest.bodyType,
      authType: selectedRequest.authType,
      bearerToken: selectedRequest.bearerToken ?? "",
      basicUsername: selectedRequest.basicUsername ?? "",
      basicPassword: selectedRequest.basicPassword ?? "",
      authScope: selectedRequest.authScope ?? "",
      timeoutMs: selectedRequest.timeoutMs,
      folderId: selectedRequest.folderId ?? null,
      wsMatch: selectedRequest.wsMatch ?? "",
      wsListenUrl: selectedRequest.wsListenUrl ?? "",
      wsListenMessage: selectedRequest.wsListenMessage ?? "",
      wsTokenInUrl: selectedRequest.wsTokenInUrl,
      wsSignalR: selectedRequest.wsSignalR,
    });
  }, [
    editorRevision(selectedId, selectedInstanceId, selectedRequest, selectedInstance),
  ]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setEditorTab(selectedInstanceId == null ? "headers" : "body");
  }, [selectedInstanceId]);

  const invalidateAll = () => {
    utils.projects.list.invalidate();
    utils.collections.list.invalidate();
    utils.folders.list.invalidate();
    utils.requests.listAll.invalidate();
    utils.requestInstances.listAll.invalidate();
    utils.runs.list.invalidate();
    utils.metrics.overview.invalidate();
    utils.metrics.forRequest.invalidate();
    utils.browserAuth.overview.invalidate();
  };

  const createRequest = trpc.requests.create.useMutation({
    onSuccess: (data) => {
      invalidateAll();
      if (data) {
        setSelectedId(data.id);
        setSelectedInstanceId(null);
      }
    },
  });
  const updateRequest = trpc.requests.update.useMutation({
    onSuccess: () => {
      invalidateAll();
      toast.success("Request saved");
    },
    onError: (e) => toast.error(e.message),
  });
  const renameRequest = trpc.requests.rename.useMutation({
    onSuccess: (_data, variables) => {
      utils.requests.listAll.invalidate();
      if (selectedId === variables.id && selectedInstanceId == null) {
        setEditor((current) => ({ ...current, name: variables.name }));
      }
      toast.success("Request renamed");
    },
    onError: (e) => toast.error(e.message),
  });
  const deleteRequest = trpc.requests.delete.useMutation({
    onSuccess: () => {
      setSelectedId(null);
      setSelectedInstanceId(null);
      invalidateAll();
    },
  });
  const moveRequest = trpc.requests.move.useMutation({
    onSuccess: () => invalidateAll(),
    onError: (e) => toast.error(e.message),
  });
  const createInstance = trpc.requestInstances.create.useMutation({
    onSuccess: (data) => {
      invalidateAll();
      if (data) {
        setSelectedId(data.requestId);
        setSelectedInstanceId(data.id);
      }
      toast.success("Instance created");
    },
    onError: (e) => toast.error(e.message),
  });
  const createInstances = trpc.requestInstances.createMany.useMutation({
    onSuccess: (data) => {
      invalidateAll();
      toast.success(`${data.length} instances created`);
    },
    onError: (e) => toast.error(e.message),
  });
  const updateInstance = trpc.requestInstances.update.useMutation({
    onSuccess: () => {
      invalidateAll();
      toast.success("Instance saved");
    },
    onError: (e) => toast.error(e.message),
  });
  const renameInstance = trpc.requestInstances.rename.useMutation({
    onSuccess: (_data, variables) => {
      utils.requestInstances.listAll.invalidate();
      if (selectedInstanceId === variables.id) {
        setEditor((current) => ({ ...current, name: variables.name }));
      }
      toast.success("Instance renamed");
    },
    onError: (e) => toast.error(e.message),
  });
  const deleteInstance = trpc.requestInstances.delete.useMutation({
    onSuccess: () => {
      setSelectedInstanceId(null);
      invalidateAll();
      toast.success("Instance deleted");
    },
    onError: (e) => toast.error(e.message),
  });
  const setProjectAuth = trpc.projects.setAuth.useMutation({
    onSuccess: () => {
      invalidateAll();
      setAuthDialog(null);
      toast.success("Project auth saved");
    },
    onError: (e) => toast.error(e.message),
  });
  const setEnvironmentAuth = trpc.projects.setEnvironmentAuth.useMutation({
    onSuccess: (_data, variables) => {
      invalidateAll();
      setAuthDialog(null);
      toast.success(`Auth saved for ${variables.environment}`);
    },
    onError: (e) => toast.error(e.message),
  });
  const setCollectionAuth = trpc.collections.setAuth.useMutation({
    onSuccess: () => {
      invalidateAll();
      setAuthDialog(null);
      toast.success("Collection auth saved");
    },
    onError: (e) => toast.error(e.message),
  });
  const setFolderAuth = trpc.folders.setAuth.useMutation({
    onSuccess: () => {
      invalidateAll();
      setAuthDialog(null);
      toast.success("Folder auth saved");
    },
    onError: (e) => toast.error(e.message),
  });

  const exportNode = async (nodeId: string, name: string) => {
    try {
      const data = await utils.collections.exportNode.fetch({ nodeId });
      const blob = new Blob([JSON.stringify(data.file, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${name.replace(/[^a-z0-9-_]+/gi, "_")}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Exported "${name}" (${data.requestCount} requests)`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Export failed");
    }
  };
  const send = trpc.runs.send.useMutation({
    onMutate: (variables) => {
      const key = executionTargetKey(
        variables.requestId ?? 0,
        variables.instanceId,
      );
      setLocalRunningTargets((current) => new Set(current).add(key));
    },
    onSuccess: (data, variables) => {
      const key = executionTargetKey(
        variables.requestId ?? 0,
        variables.instanceId,
      );
      setResponsesByTarget((current) => ({
        ...current,
        [key]: data.outcome,
      }));
      invalidateAll();
    },
    onError: (e) => toast.error(e.message),
    onSettled: (_data, _error, variables) => {
      const key = executionTargetKey(
        variables.requestId ?? 0,
        variables.instanceId,
      );
      setLocalRunningTargets((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    },
  });
  const setActiveEnvironment = trpc.projects.setActiveEnvironment.useMutation({
    onSuccess: () => utils.projects.list.invalidate(),
    onError: (e) => toast.error(e.message),
  });
  const playCollection = trpc.runs.runCollection.useMutation({
    onSuccess: (data) => {
      invalidateAll();
      toast.success(`Collection run finished (${data.count} requests)`);
    },
    onError: (e) => toast.error(e.message),
  });
  const importJson = trpc.collections.importJson.useMutation({
    onSuccess: (data) => {
      invalidateAll();
      setImportOpen(false);
      setImportText("");
      setImportProjectId("none");
      utils.tree.sync.invalidate();
      toast.success(
        `Imported "${data.name}" — ${data.imported} requests` +
          (data.folders > 0 ? ` in ${data.folders} folders` : "") +
          (data.warnings.length ? ` (${data.warnings.length} warnings)` : ""),
      );
      for (const w of data.warnings.slice(0, 5)) toast.warning(w);
    },
    onError: (e) => toast.error(`Import failed: ${e.message}`),
  });
  const importCurl = trpc.requests.importCurl.useMutation({
    onSuccess: (data) => {
      invalidateAll();
      setCurlOpen(false);
      window.setTimeout(() => {
        setCurlText("");
        setCurlName("");
        setCurlNameEdited(false);
        setCurlInstanceRequest(null);
        setCurlFolderId(null);
      }, 200);
      if (data.request) {
        if (data.request.nodeId)
          setExpandedNodes((prev) => new Set(prev).add(data.request!.nodeId!));
        setSelectedId(data.request.id);
        setSelectedInstanceId(null);
      }
      toast.success("Request created from curl command");
      for (const w of data.warnings.slice(0, 5)) toast.warning(w);
    },
    onError: (e) => toast.error(`curl import failed: ${e.message}`),
  });
  const importCurlInstance = trpc.requestInstances.importCurl.useMutation({
    onSuccess: (data) => {
      invalidateAll();
      setCurlOpen(false);
      window.setTimeout(() => {
        setCurlText("");
        setCurlName("");
        setCurlNameEdited(false);
        setCurlInstanceRequest(null);
      }, 200);
      if (data.instance) {
        setSelectedId(data.instance.requestId);
        setSelectedInstanceId(data.instance.id);
      }
      toast.success("Instance created from cURL command");
      for (const warning of data.warnings.slice(0, 5)) toast.warning(warning);
    },
    onError: (e) => toast.error(`cURL instance import failed: ${e.message}`),
  });

  const toggleNode = (id: string) => {
    setExpandedNodes((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSave = () => {
    if (!selectedId) return;
    if (selectedInstanceId != null) {
      updateInstance.mutate({
        id: selectedInstanceId,
        name: editor.name,
        url: editor.url,
        body: editor.body || null,
        bodyType: editor.bodyType,
      });
      return;
    }
    updateRequest.mutate({
      id: selectedId,
      folderId: editor.folderId,
      name: editor.name,
      method: editor.method,
      url: editor.url,
      headers: JSON.stringify(editor.headers),
      body: editor.body || null,
      bodyType: editor.bodyType,
      authType: editor.authType,
      bearerToken: editor.bearerToken || null,
      basicUsername: editor.basicUsername || null,
      basicPassword: editor.basicPassword || null,
      authScope: editor.authScope || null,
      timeoutMs: editor.timeoutMs,
      wsMatch: editor.wsMatch || null,
      wsListenUrl: editor.wsListenUrl || null,
      wsListenMessage: editor.wsListenMessage || null,
      wsTokenInUrl: editor.wsTokenInUrl,
      wsSignalR: editor.wsSignalR,
    });
  };

  // environment: send with another one than the project's active one (null: none).
  // listen: Send & Listen, which waits on the Socket tab's socket; a plain Send is the HTTP call alone.
  const sendPayload = (environment?: string | null, listen = false) => ({
    name: editor.name,
    method: editor.method,
    url: editor.url,
    headers: JSON.stringify(editor.headers),
    body: editor.body || null,
    bodyType: editor.bodyType,
    authType: editor.authType,
    bearerToken: editor.bearerToken || null,
    basicUsername: editor.basicUsername || null,
    basicPassword: editor.basicPassword || null,
    authScope: editor.authScope || null,
    timeoutMs: editor.timeoutMs,
    requestId: selectedId ?? undefined,
    instanceId: selectedInstanceId ?? undefined,
    collectionId: selectedRequest?.collectionId,
    folderId: editor.folderId,
    wsMatch: editor.wsMatch || null,
    wsListenUrl: listen ? editor.wsListenUrl || null : null,
    wsListenMessage: listen ? editor.wsListenMessage || null : null,
    wsTokenInUrl: editor.wsTokenInUrl,
    wsSignalR: editor.wsSignalR,
    environment,
  });
  const curl = trpc.runs.curl.useMutation({
    onSuccess: (command) => navigator.clipboard.writeText(command).then(
      () => toast.success("cURL command copied (it includes credentials)"),
      () => toast.error("Could not copy to the clipboard")),
    onError: (err) => toast.error(err.message),
  });
  const copyAsCurl = (shell: "bash" | "cmd") => {
    if (!editor.url.trim()) return toast.error("Enter a URL first");
    curl.mutate({ ...sendPayload(), shell });
  };
  const handleSend = (environment?: string | null, listen = false) => {
    if (selectedTargetIsRunning) return;
    if (!editor.url.trim()) {
      toast.error("Enter a URL first");
      return;
    }
    const name = environment === undefined ? (selectedProject?.activeEnvironment ?? null) : environment;
    const env = parseProjectEnvironments(selectedProject?.environments).find((item) => item.name === name);
    const run = () => send.mutate(sendPayload(environment, listen));
    if (!env?.confirmSend) return run();
    openConfirm({
      title: `Send to ${env.name}?`,
      description: `${editor.method} “${editor.name}” will be sent with the "${env.name}" environment.`,
      confirmLabel: "Send",
      onConfirm: run,
    });
  };

  const listensOnSocket = editor.method !== "WS" && editor.wsListenUrl.trim() !== "";

  // One switch: a body spread over lines gets minified onto one line, a one-line body gets beautified.
  const jsonBodyIsPretty = editor.body.trim().includes("\n");
  const handleBeautifyJson = () => {
    if (editor.bodyType !== "json") return;
    try {
      const parsed = JSON.parse(editor.body);
      const formatted = jsonBodyIsPretty ? JSON.stringify(parsed) : JSON.stringify(parsed, null, 2);
      setEditor((state) => ({ ...state, body: formatted }));
    } catch {
      toast.error(`Body contains invalid JSON. Fix it, then ${jsonBodyIsPretty ? "minify" : "beautify"}.`);
    }
  };

  const setHeader = (idx: number, patch: Partial<HeaderEntry>) => {
    setEditor((e) => ({
      ...e,
      headers: e.headers.map((h, i) => (i === idx ? { ...h, ...patch } : h)),
    }));
  };

  const renderRequestRow = (req: {
    id: number;
    name: string;
    method: string;
    averageLatencyMs: number | null;
    body: string | null;
    bodyType: string;
    authType: string;
  }) => {
    const isDragging = dragItem?.kind === "request" && dragItem.id === req.id;
    const isPicked = picked.size > 1 && picked.has(`request:${req.id}`);
    const requestIsRunning = runningTargets.has(executionTargetKey(req.id));
    const childInstances = instancesByRequest.get(req.id) ?? [];
    const openRenameRequest = () =>
      openNameDialog({
        title: "Rename request",
        label: "Request name",
        initial: req.name,
        submitLabel: "Rename",
        onSubmit: (name) => renameRequest.mutate({ id: req.id, name }),
      });
    return (
      <div key={req.id}>
        <div
          {...dragProps({ kind: "request", id: req.id })}
          className={`group flex cursor-grab active:cursor-grabbing items-center gap-2 rounded px-1.5 py-1 text-sm ${
            isDragging ? "opacity-40" : ""
          } ${
            selectedId === req.id && selectedInstanceId == null
              ? "bg-zinc-800"
              : "hover:bg-zinc-900"
          } ${isPicked ? "ring-1 ring-inset ring-violet-400/60 bg-violet-500/25" : ""}`}
          style={
            selectedId === req.id && selectedInstanceId == null && selectedEnvironment
              ? { backgroundColor: `${selectedEnvironment.color}2e`, boxShadow: `inset 2px 0 0 ${selectedEnvironment.color}` }
              : undefined
          }
          tabIndex={0}
          onClick={(event) => {
            if (pickRow(`request:${req.id}`, event)) return;
            setSelectedId(req.id);
            setSelectedInstanceId(null);
          }}
          onKeyDown={(event) => {
            if (event.key !== "F2") return;
            event.preventDefault();
            event.stopPropagation();
            openRenameRequest();
          }}
        >
          <span
            className={`w-12 shrink-0 text-[10px] font-bold ${methodClassName(req.method)}`}
          >
            {req.method}
          </span>
          <span className="min-w-0 flex-1 truncate text-zinc-300">
            {req.name}
          </span>
          {req.authType !== "inherit" && (
            <KeyRound
              className="h-3 w-3 shrink-0 animate-pulse text-violet-400"
              aria-label={`${req.name} has its own authentication: ${req.authType}`}
            >
              <title>{`Own authentication: ${req.authType} (replaces the inherited one)`}</title>
            </KeyRound>
          )}
          {requestIsRunning && (
            <Loader2
              className="h-3.5 w-3.5 shrink-0 animate-spin text-violet-400"
              aria-label={`${req.name} is waiting for a response`}
            />
          )}
          <span
            className="w-14 shrink-0 text-right font-mono text-[10px] tabular-nums text-zinc-500 group-hover:hidden"
            title={
              req.averageLatencyMs == null
                ? "No HTTP 200 responses recorded yet"
                : "Average response time from HTTP 200 responses only"
            }
          >
            {req.averageLatencyMs == null
              ? "—"
              : `${Math.round(req.averageLatencyMs)} ms`}
          </span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                title="Create an instance from this request"
                aria-label={`Create an instance from ${req.name}`}
                className="hidden shrink-0 text-zinc-500 hover:text-violet-400 group-hover:block focus:block data-[state=open]:block"
                onClick={(event) => event.stopPropagation()}
              >
                <CopyPlus className="h-3 w-3" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="border-zinc-800 bg-zinc-900 text-zinc-100"
              onClick={(event) => event.stopPropagation()}
            >
              <DropdownMenuItem
                className="cursor-pointer"
                onSelect={() => createInstance.mutate({ requestId: req.id })}
              >
                <CopyPlus className="mr-2 h-3.5 w-3.5" />
                Add blank instance
              </DropdownMenuItem>
              <DropdownMenuItem
                className="cursor-pointer"
                onSelect={() => setPayloadInstanceRequest({ id: req.id, name: req.name, body: req.body, bodyType: req.bodyType })}
              >
                <Braces className="mr-2 h-3.5 w-3.5" />
                Customize from payload
              </DropdownMenuItem>
              <DropdownMenuItem
                className="cursor-pointer"
                onSelect={() =>
                  openCurlForInstance({ id: req.id, name: req.name })
                }
              >
                <Terminal className="mr-2 h-3.5 w-3.5" />
                Add instance from cURL
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <button
            title="Rename request (F2)"
            aria-label={`Rename ${req.name}`}
            className="hidden shrink-0 text-zinc-500 hover:text-zinc-200 group-hover:block focus:block"
            onClick={(event) => {
              event.stopPropagation();
              openRenameRequest();
            }}
          >
            <Pencil className="h-3 w-3" />
          </button>
          <button
            title="Delete request"
            aria-label={`Delete ${req.name}`}
            className="hidden shrink-0 text-zinc-500 hover:text-red-400 group-hover:block focus:block"
            onClick={(e) => {
              e.stopPropagation();
              openConfirm({
                title: "Delete request",
                description: `Delete request "${req.name}" and its instances? Historical runs stay in Metrics.`,
                confirmLabel: "Delete request",
                onConfirm: () => deleteRequest.mutate({ id: req.id }),
              });
            }}
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
        {childInstances.length > 0 && (
          <div className="ml-5 border-l border-violet-900/60 pl-1.5">
            {childInstances.map((instance) => (
              <div
                key={instance.id}
                className={`group/instance flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-sm ${
                  selectedInstanceId === instance.id
                    ? "bg-green-300/50 text-green-950"
                    : "text-green-100 hover:bg-green-300/15 hover:text-green-100"
                } ${picked.size > 1 && picked.has(`instance:${instance.id}`) ? "ring-1 ring-inset ring-violet-400/70" : ""}`}
                onClick={(event) => {
                  if (pickRow(`instance:${instance.id}`, event)) return;
                  setSelectedId(req.id);
                  setSelectedInstanceId(instance.id);
                }}
              >
                <GitBranch className="h-3 w-3 shrink-0 text-violet-400" />
                <span className="min-w-0 flex-1 truncate">{instance.name}</span>
                <InstancePayloadLens
                  name={instance.name}
                  url={instance.url}
                  body={instance.body ?? req.body}
                />
                {runningTargets.has(
                  executionTargetKey(req.id, instance.id),
                ) && (
                  <Loader2
                    className="h-3.5 w-3.5 shrink-0 animate-spin text-violet-400"
                    aria-label={`${instance.name} is waiting for a response`}
                  />
                )}
                <span
                  className="w-14 shrink-0 text-right font-mono text-[10px] tabular-nums text-zinc-500"
                  title={
                    instance.averageLatencyMs == null
                      ? "No HTTP 200 responses recorded for this instance"
                      : "This instance's average response time from HTTP 200 responses"
                  }
                >
                  {instance.averageLatencyMs == null
                    ? "—"
                    : `${Math.round(instance.averageLatencyMs)} ms`}
                </span>
                <button
                  title="Rename instance"
                  aria-label={`Rename instance ${instance.name}`}
                  className="invisible text-zinc-500 hover:text-zinc-200 group-hover/instance:visible focus:visible"
                  onClick={(e) => {
                    e.stopPropagation();
                    openNameDialog({
                      title: "Rename instance",
                      label: "Instance name",
                      initial: instance.name,
                      submitLabel: "Rename",
                      onSubmit: (name) => renameInstance.mutate({ id: instance.id, name }),
                    });
                  }}
                >
                  <Pencil className="h-3 w-3" />
                </button>
                <button
                  title="Delete instance"
                  aria-label={`Delete instance ${instance.name}`}
                  className="invisible text-zinc-500 hover:text-red-400 group-hover/instance:visible focus:visible"
                  onClick={(e) => {
                    e.stopPropagation();
                    openConfirm({
                      title: "Delete instance",
                      description: `Delete instance "${instance.name}"? Its historical timings stay in Metrics.`,
                      confirmLabel: "Delete instance",
                      onConfirm: () =>
                        deleteInstance.mutate({ id: instance.id }),
                    });
                  }}
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  const openNameDialog = (opts: {
    title: string;
    description?: string;
    label: string;
    placeholder?: string;
    initial?: string;
    submitLabel?: string;
    onSubmit: (value: string) => void;
  }) => {
    setNameDialogNonce((n) => n + 1);
    setNameDialog(opts);
  };

  const openConfirm = (opts: {
    title: string;
    description?: string;
    confirmLabel?: string;
    onConfirm: () => void;
  }) => setConfirmDialog(opts);

  // The browser session state of a level set to browser auth, for the badge on its key icon.
  const browserSessionHealth = (owner: string): SessionHealth | null => {
    const entry = browserSessionsQuery.data?.find((item) => item.owner === owner);
    if (!entry) return null;
    if (!entry.status) return { level: "signedOut", text: entry.error ?? "Not signed in." };
    if (entry.status.authenticating) return { level: "soon", text: "Signing in…" };
    return sessionHealth(entry.status, browserSessionsQuery.dataUpdatedAt);
  };

  // Tells when a browser session expires (or is about to), before a call runs into it.
  const sessionLevels = useRef(new Map<string, SessionHealth["level"]>());
  useEffect(() => {
    for (const entry of browserSessionsQuery.data ?? []) {
      if (!entry.status || entry.status.authenticating) continue;
      const health = sessionHealth(entry.status, browserSessionsQuery.dataUpdatedAt);
      const before = sessionLevels.current.get(entry.owner);
      sessionLevels.current.set(entry.owner, health.level);
      if (before === health.level) continue;
      const toastId = `browser-session:${entry.owner}`;
      if (health.level !== "expired" && health.level !== "soon") {
        toast.dismiss(toastId);
        continue;
      }
      const notify = health.level === "soon" ? toast.warning : toast.error;
      notify(`${entry.name}: ${health.level === "soon" ? "session expires soon" : "session expired"}`, {
        id: toastId,
        description: health.text,
        duration: health.level === "soon" ? 30_000 : Infinity,
        action: {
          label: "Authenticate",
          onClick: () => openAuthDialog(entry.kind, entry.id, entry.name),
        },
      });
    }
  }, [browserSessionsQuery.data, browserSessionsQuery.dataUpdatedAt]);

  const openAuthDialog = (
    kind: "project" | "collection" | "folder",
    id: number,
    name: string,
  ) => {
    // A project with environments opens on the active one: that is the auth in use.
    const project = kind === "project" ? projectsData.find((p) => p.id === id) : undefined;
    const environment = project && parseProjectEnvironments(project.environments).some((env) => env.name === project.activeEnvironment)
      ? project.activeEnvironment
      : null;
    setAuthDialogNonce((n) => n + 1);
    setAuthDialog({ kind, id, name, environment });
  };

  const saveAuthDialog = (value: AuthConfigValues) => {
    if (!authDialog) return;
    const payload = {
      id: authDialog.id,
      authType: value.authType,
      bearerToken: value.bearerToken || null,
      basicUsername: value.basicUsername || null,
      basicPassword: value.basicPassword || null,
      authScope: value.authScope || null,
    };
    if (authDialog.kind === "project" && authDialog.environment != null)
      setEnvironmentAuth.mutate({ ...payload, environment: authDialog.environment });
    else if (authDialog.kind === "project") setProjectAuth.mutate(payload);
    else if (authDialog.kind === "collection")
      setCollectionAuth.mutate(payload);
    else setFolderAuth.mutate(payload);
  };

  const authDialogInitial = (): AuthConfigValues => {
    const empty: AuthConfigValues = {
      authType: "inherit",
      bearerToken: "",
      basicUsername: "",
      basicPassword: "",
      authScope: "",
    };
    if (!authDialog) return empty;
    const row =
      authDialog.kind === "project"
        ? projectsData.find((p) => p.id === authDialog.id)
        : authDialog.kind === "collection"
          ? (collectionsQuery.data ?? []).find((c) => c.id === authDialog.id)
          : (foldersQuery.data ?? []).find((f) => f.id === authDialog.id);
    if (!row) return empty;
    const own =
      authDialog.kind === "project" && authDialog.environment != null
        ? parseProjectEnvironments((row as { environments: string }).environments).find((env) => env.name === authDialog.environment)?.auth
        : undefined;
    if (authDialog.kind === "project" && authDialog.environment != null && !own) return empty;
    const source = own ?? row;
    return {
      authType: source.authType ?? "inherit",
      bearerToken: source.bearerToken ?? "",
      basicUsername: source.basicUsername ?? "",
      basicPassword: source.basicPassword ?? "",
      authScope: source.authScope ?? "",
    };
  };

  // The project the auth dialog's level belongs to: its variables and active environment apply.
  const authDialogProject = () => {
    if (!authDialog) return undefined;
    const collectionId =
      authDialog.kind === "collection"
        ? authDialog.id
        : (foldersQuery.data ?? []).find((f) => f.id === authDialog.id)?.collectionId;
    const projectId =
      authDialog.kind === "project"
        ? authDialog.id
        : (collectionsQuery.data ?? []).find((c) => c.id === collectionId)?.projectId;
    return projectsData.find((p) => p.id === projectId);
  };

  // The variables the auth dialog's level resolves against, for {{variable}} suggestions.
  const authDialogVariables = () =>
    authDialog ? effectiveProjectVariables(authDialogProject(), authDialog.kind === "project" ? authDialog.environment : undefined) : [];

  // --- Local Lightyear hierarchy -------------------------------------------
  // Structure (create, rename, move, delete) is stored in data/tree.json;
  // SQLite project/collection/folder rows carry per-node settings. See api/tree.ts.
  const childNodes = (parentId: string | null) =>
    treeNodesList
      .filter((node) => node.parentId === parentId)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name));

  /** The collection and deepest folder rows a node maps to, as the request APIs take them. */
  const nodeTarget = (node: TreeNode) => {
    const path = pathOf(treeNodesList, node.id).reverse();
    const collection = path.find((n) => n.type === "collection" || n.type === "view");
    const folder = path.find((n) => n.type === "topic" || n.type === "folder");
    const collectionId = collection ? collectionRowByNode.get(collection.id)?.id : undefined;
    if (collectionId == null) return null;
    return { collectionId, folderId: folder ? (folderRowByNode.get(folder.id)?.id ?? null) : null };
  };

  const treeApi = async (method: string, path: string, body?: unknown) => {
    const endpoint = isProjectZ ? `/api/platform/tree${path}` : `/api/tree${path}`;
    const response = await fetch(endpoint, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Could not update the workspace hierarchy.");
    await utils.tree.sync.invalidate();
    invalidateAll();
    return data;
  };

  const createNode = (parent: TreeNode | null, type: NodeType) =>
    openNameDialog({
      title: `New ${NODE_TYPES[type].label.toLowerCase()}`,
      label: "Name",
      description: parent
        ? `It will be created inside "${parent.name}".`
        : "Organize collections, variables, environments, and auth under a project.",
      submitLabel: "Create",
      onSubmit: (name) => {
        if (parent) setExpandedNodes((prev) => new Set(prev).add(parent.id));
        treeApi("POST", "/nodes", { parentId: parent?.id ?? null, type, name }).catch((e) => toast.error(e.message));
      },
    });

  const renameNode = (node: TreeNode) =>
    openNameDialog({
      title: `Rename ${NODE_TYPES[node.type].label.toLowerCase()}`,
      label: "Name",
      initial: node.name,
      submitLabel: "Rename",
      onSubmit: (name) =>
        treeApi("PATCH", `/nodes/${encodeURIComponent(node.id)}`, { name }).catch((e) => toast.error(e.message)),
    });

  const deleteNode = (node: TreeNode) =>
    openConfirm({
      title: `Delete ${NODE_TYPES[node.type].label.toLowerCase()}`,
      description: `Delete "${node.name}" and everything inside it? Requests inside move to Unfiled requests.`,
      confirmLabel: "Delete",
      onConfirm: () =>
        treeApi("DELETE", `/nodes/${encodeURIComponent(node.id)}`).catch((e) => toast.error(e.message)),
    });

  type DragItem = { kind: "request"; id: number } | { kind: "node"; id: string };

  /** The tree rows in the order they are drawn, for Shift+click ranges. */
  const visibleKeys = () => {
    const keys: string[] = [];
    const pushRequest = (req: { id: number }) => {
      keys.push(`request:${req.id}`);
      for (const instance of instancesByRequest.get(req.id) ?? []) keys.push(`instance:${instance.id}`);
    };
    const walk = (parentId: string | null) => {
      for (const node of childNodes(parentId)) {
        keys.push(`node:${node.id}`);
        if (!expandedNodes.has(node.id)) continue;
        walk(node.id);
        (requestsByNode.get(node.id) ?? []).forEach(pushRequest);
      }
    };
    walk(null);
    unfiledRequests.forEach(pushRequest);
    return keys;
  };

  /**
   * Ctrl/Cmd+click toggles a row in the selection, Shift+click selects from the last clicked row to this one.
   * Returns true when the click was a selection gesture (the row should not also be opened).
   */
  const pickRow = (key: string, event: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => {
    const additive = event.ctrlKey || event.metaKey;
    const anchor = pickAnchor.current;
    if (event.shiftKey && anchor && anchor !== key) {
      const order = visibleKeys();
      const from = order.indexOf(anchor);
      const to = order.indexOf(key);
      if (from >= 0 && to >= 0) {
        const range = order.slice(Math.min(from, to), Math.max(from, to) + 1);
        setPicked((prev) => new Set(additive ? [...prev, ...range] : range));
        return true;
      }
    }
    if (additive || event.shiftKey) {
      setPicked((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
      pickAnchor.current = key;
      return true;
    }
    setPicked(new Set([key]));
    pickAnchor.current = key;
    return false;
  };

  const clearPicked = () => {
    setPicked(new Set());
    pickAnchor.current = null;
  };

  const deletePicked = () => {
    const nodeIds = new Set<string>();
    const requestIds = new Set<number>();
    const instanceIds = new Set<number>();
    for (const key of picked) {
      const [kind, id] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
      if (kind === "node" && nodeById.has(id)) nodeIds.add(id);
      else if (kind === "request") requestIds.add(Number(id));
      else if (kind === "instance") instanceIds.add(Number(id));
    }
    // Whatever sits inside a deleted node or request goes with it: only delete the outermost selected items.
    const topNodes = [...nodeIds].filter(
      (id) => !pathOf(treeNodesList, id).some((n) => n.id !== id && nodeIds.has(n.id)),
    );
    const instanceRequest = new Map((instancesQuery.data ?? []).map((i) => [i.id, i.requestId]));
    const ownInstances = [...instanceIds].filter((id) => !requestIds.has(instanceRequest.get(id) ?? -1));
    const total = topNodes.length + requestIds.size + ownInstances.length;
    if (total === 0) return;
    const parts = [
      topNodes.length && `${topNodes.length} ${topNodes.length === 1 ? "node" : "nodes"}`,
      requestIds.size && `${requestIds.size} ${requestIds.size === 1 ? "request" : "requests"}`,
      ownInstances.length && `${ownInstances.length} ${ownInstances.length === 1 ? "instance" : "instances"}`,
    ].filter(Boolean);
    openConfirm({
      title: `Delete ${total} ${total === 1 ? "item" : "items"}`,
      description: `Delete ${parts.join(", ")}${topNodes.length ? " and everything inside the nodes" : ""}? Requests that were inside a deleted node move to Unfiled requests unless they are selected too. Historical runs stay in Metrics.`,
      confirmLabel: "Delete",
      onConfirm: () => {
        void (async () => {
          let failed = 0;
          const attempt = async (run: () => Promise<unknown>) => {
            try {
              await run();
            } catch {
              failed++;
            }
          };
          for (const id of ownInstances) await attempt(() => utils.client.requestInstances.delete.mutate({ id }));
          for (const id of requestIds) await attempt(() => utils.client.requests.delete.mutate({ id }));
          // One at a time: each delete rewrites the shared tree file.
          for (const id of topNodes) await attempt(() => treeApi("DELETE", `/nodes/${encodeURIComponent(id)}`));
          if ((selectedId != null && requestIds.has(selectedId)) || (selectedInstanceId != null && instanceIds.has(selectedInstanceId))) {
            setSelectedId(null);
            setSelectedInstanceId(null);
          }
          clearPicked();
          await utils.tree.sync.invalidate();
          invalidateAll();
          if (failed) toast.error(`${failed} of ${total} could not be deleted`);
          else toast.success(`Deleted ${total} ${total === 1 ? "item" : "items"}`);
        })();
      },
    });
  };

  const canDropOn = (item: DragItem, target: TreeNode) => {
    if (item.kind === "request") return nodeTarget(target) != null;
    const moving = nodeById.get(item.id);
    return (
      !!moving &&
      canContain(target.type, moving.type) &&
      !pathOf(treeNodesList, target.id).some((n) => n.id === moving.id)
    );
  };

  const applyDrop = (item: DragItem, target: TreeNode) => {
    setExpandedNodes((prev) => new Set(prev).add(target.id));
    if (item.kind === "request") {
      const at = nodeTarget(target);
      if (at) moveRequest.mutate({ id: item.id, ...at });
    } else {
      treeApi("PATCH", `/nodes/${encodeURIComponent(item.id)}`, { parentId: target.id }).catch((e) => toast.error(e.message));
    }
  };

  const dragProps = (item: DragItem) => ({
    draggable: true,
    onDragStart: (e: DragEvent) => {
      e.stopPropagation();
      setDragItem(item);
      setDropTarget(null);
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", `${item.kind}:${item.id}`);
    },
    onDragEnd: () => {
      setDragItem(null);
      setDropTarget(null);
    },
  });

  const dropProps = (target: TreeNode) => {
    const valid = dragItem != null && canDropOn(dragItem, target);
    const active = valid && dropTarget === target.id;
    const handlers = {
      onDragOver: (e: DragEvent) => {
        if (!valid) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        if (dropTarget !== target.id) setDropTarget(target.id);
      },
      onDrop: (e: DragEvent) => {
        if (!valid || !dragItem) return;
        e.preventDefault();
        e.stopPropagation();
        applyDrop(dragItem, target);
        setDragItem(null);
        setDropTarget(null);
      },
    };
    return { handlers, active };
  };

  /** Open the "From cURL" dialog pre-targeted at a collection or folder. */
  const openCurlFor = (
    collectionId: number,
    folderId: number | null = null,
  ) => {
    setCurlInstanceRequest(null);
    setCurlCollectionId(String(collectionId));
    setCurlFolderId(folderId);
    setCurlOpen(true);
  };

  /** Open the same importer in instance mode for one mother request. */
  const openCurlForInstance = (request: { id: number; name: string }) => {
    setCurlInstanceRequest(request);
    setCurlNameEdited(false);
    setCurlName(requestNameFromCurl(curlText));
    setCurlOpen(true);
  };

  const nodeIcon: Record<NodeType, ReactNode> = {
    project: <Briefcase className="h-3.5 w-3.5 shrink-0 text-violet-400" />,
    collection: <Boxes className="h-3.5 w-3.5 shrink-0 text-sky-400" />,
    view: <AppWindow className="h-3.5 w-3.5 shrink-0 text-pink-400" />,
    topic: <Hash className="h-3.5 w-3.5 shrink-0 text-teal-400" />,
    folder: <Folder className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
  };

  const environmentColor = (project: NonNullable<typeof projectsQuery.data>[number]) =>
    parseProjectEnvironments(project.environments).find((env) => env.name === project.activeEnvironment)?.color ??
    ENVIRONMENT_COLOR;
  // The open request's environment: tints its sidebar row and its URL bar.
  const selectedEnvironment = selectedProject?.activeEnvironment
    ? { name: selectedProject.activeEnvironment, color: environmentColor(selectedProject) }
    : null;
  // A project's environment picker: a flag beside the row's action icons when one is active, else a hover action.
  const environmentMenu = (project: NonNullable<typeof projectsQuery.data>[number], trigger: ReactNode) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="border-zinc-800 bg-zinc-900 text-zinc-100">
        {[null, ...parseProjectEnvironments(project.environments)].map((env) => (
          <DropdownMenuItem
            key={env?.name ?? ""}
            className="cursor-pointer"
            onSelect={() => setActiveEnvironment.mutate({ id: project.id, name: env?.name ?? null })}
          >
            <Check className={`mr-2 h-3.5 w-3.5 ${project.activeEnvironment === (env?.name ?? null) ? "" : "invisible"}`} />
            {env && <Flag className="mr-1.5 h-3 w-3" style={{ color: env.color ?? ENVIRONMENT_COLOR }} />}
            {env?.name ?? "No environment"}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="cursor-pointer"
          onSelect={() => setVariablesProject({ ...project, openEnvironment: project.activeEnvironment })}
        >
          <Braces className="mr-2 h-3.5 w-3.5" />
          Manage environments…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const renderSharedRow = (item: SharedItem) => (
    <a
      key={`${item.app}:${item.id}`}
      href={sharedItemUrl(item)}
      title={`Open in ${PROJECT_Z_APPS[item.app].name}`}
      className="flex items-center gap-2 rounded px-1.5 py-1 text-sm text-zinc-300 hover:bg-zinc-900"
    >
      <img
        src={PROJECT_Z_APPS[item.app].mark}
        alt={PROJECT_Z_APPS[item.app].name}
        className="h-3.5 w-3.5 shrink-0 object-contain"
      />
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
    </a>
  );

  const renderNode = (node: TreeNode): ReactNode => {
    const kids = childNodes(node.id);
    const items = requestsByNode.get(node.id) ?? [];
    const shared = sharedByNode.get(node.id) ?? [];
    const open = expandedNodes.has(node.id);
    const drop = dropProps(node);
    const isPicked = picked.size > 1 && picked.has(`node:${node.id}`);
    const target = nodeTarget(node);
    const projectRow = projectRowByNode.get(node.id);
    const collectionRow = collectionRowByNode.get(node.id);
    const folderRow = folderRowByNode.get(node.id);
    const actionClass = "hidden text-zinc-400 hover:text-zinc-200 group-hover:block";
    return (
      <div
        key={node.id}
        {...drop.handlers}
        className={`mb-0.5 rounded-md ${drop.active ? "bg-violet-500/10 ring-1 ring-inset ring-violet-400/75" : ""}`}
        // A project with an active environment gets a faint wash of its color over everything below it.
        style={projectRow?.activeEnvironment && !drop.active ? { backgroundColor: `${environmentColor(projectRow)}14` } : undefined}
      >
        <div
          className={`group flex items-center gap-1 rounded-md px-1.5 py-1 hover:bg-zinc-900 ${
            node.type === "project" ? "" : "cursor-grab active:cursor-grabbing"
          } ${dragItem?.kind === "node" && dragItem.id === node.id ? "opacity-40" : ""} ${
            isPicked ? "bg-violet-500/25 ring-1 ring-inset ring-violet-400/50" : ""
          }`}
          title={NODE_TYPES[node.type].label}
          onClick={(event) => {
            // Buttons and menus inside the row do their own thing.
            if ((event.target as HTMLElement).closest("button, a, input, [role='menuitem']")) return;
            pickRow(`node:${node.id}`, event);
          }}
          {...(node.type === "project" ? {} : dragProps({ kind: "node", id: node.id }))}
        >
          <button onClick={() => toggleNode(node.id)} className="text-zinc-500" aria-label={`Toggle ${node.name}`}>
            {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </button>
          {nodeIcon[node.type]}
          <span className={`min-w-0 flex-1 truncate text-sm ${node.type === "folder" ? "text-zinc-300" : "font-medium text-zinc-200"}`}>
            {node.name}
          </span>
          {items.length + shared.length > 0 && (
            <span className="shrink-0 rounded bg-zinc-800 px-1.5 text-[10px] leading-4 text-zinc-400">
              {items.length + shared.length}
            </span>
          )}
          {projectRow?.activeEnvironment &&
            environmentMenu(
              projectRow,
              <button
                title={`Environment: ${projectRow.activeEnvironment} (click to switch)`}
                style={environmentStyle(environmentColor(projectRow))}
                className="flex max-w-[45%] shrink-0 items-center gap-1 rounded px-1.5 text-[10px] font-medium leading-4 hover:brightness-125"
              >
                <Flag className="h-2.5 w-2.5 shrink-0" />
                <span className="truncate">{projectRow.activeEnvironment}</span>
              </button>,
            )}
          {collectionRow && (
            <button
              title={`Run ${NODE_TYPES[node.type].label.toLowerCase()}`}
              className="hidden text-violet-400 hover:text-violet-300 group-hover:block"
              onClick={() => {
                const run = () => playCollection.mutate({ id: collectionRow.id });
                const project = projectsData.find((p) => p.id === collectionRow.projectId);
                const env = parseProjectEnvironments(project?.environments).find((e) => e.name === project?.activeEnvironment);
                if (!env?.confirmSend) return run();
                openConfirm({
                  title: `Run ${node.name} on ${env.name}?`,
                  description: `Every request in it will be sent with the "${env.name}" environment.`,
                  confirmLabel: "Run",
                  onConfirm: run,
                });
              }}
            >
              {playCollection.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            </button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button title="Add" aria-label={`Add inside ${node.name}`} className="invisible text-zinc-400 hover:text-zinc-200 group-hover:visible">
                <Plus className="h-3.5 w-3.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="border-zinc-800 bg-zinc-900 text-zinc-100">
              {NODE_TYPES[node.type].children.map((type) => (
                <DropdownMenuItem key={type} className="cursor-pointer" onSelect={() => createNode(node, type)}>
                  <span className="mr-2">{nodeIcon[type]}</span>
                  New {NODE_TYPES[type].label.toLowerCase()}
                </DropdownMenuItem>
              ))}
              {target && (
                <>
                  <DropdownMenuItem
                    className="cursor-pointer"
                    onSelect={() => {
                      setExpandedNodes((prev) => new Set(prev).add(node.id));
                      createRequest.mutate({ ...target, name: "New request", method: "GET", url: "" });
                    }}
                  >
                    <Plus className="mr-2 h-3.5 w-3.5" />
                    Add blank request
                  </DropdownMenuItem>
                  <DropdownMenuItem className="cursor-pointer" onSelect={() => openCurlFor(target.collectionId, target.folderId)}>
                    <Terminal className="mr-2 h-3.5 w-3.5" />
                    Add from cURL
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <button title={`Export ${NODE_TYPES[node.type].label.toLowerCase()} as JSON`} className={actionClass} onClick={() => exportNode(node.id, node.name)}>
            <Download className="h-3.5 w-3.5" />
          </button>
          {projectRow && (
            <>
              <button title="Project variables (available as {{variableName}})" className={actionClass} onClick={() => setVariablesProject(projectRow)}>
                <Braces className="h-3.5 w-3.5" />
              </button>
              {!projectRow.activeEnvironment &&
                environmentMenu(
                  projectRow,
                  <button title="Environment" aria-label={`Environment for ${node.name}`} className="invisible text-zinc-400 hover:text-zinc-200 group-hover:visible">
                    <Flag className="h-3.5 w-3.5" />
                  </button>,
                )}
              <button title="Configure virtual users for execution lists" className={actionClass} onClick={() => setVirtualUsersProject(projectRow)}>
                <Users className="h-3.5 w-3.5" />
              </button>
            </>
          )}
          {(projectRow || collectionRow || folderRow) && (() => {
            const authType = projectRow ? projectAuthOf(projectRow).authType : (collectionRow ?? folderRow)?.authType;
            // Below the project everything inherits by default: a level with its own auth stands out by blinking.
            const overrides = !projectRow && authType != null && authType !== "inherit";
            const authSet = overrides || (authType != null && authType !== "inherit" && authType !== "none");
            const session =
              authType === "browser"
                ? browserSessionHealth(
                    projectRow ? `project:${projectRow.id}` : collectionRow ? `collection:${collectionRow.id}` : `folder:${folderRow!.id}`,
                  )
                : null;
            const environmentNote = projectRow?.activeEnvironment ? ` for ${projectRow.activeEnvironment}` : "";
            const label = overrides
              ? `Own authentication: ${authType} (replaces the inherited one for everything below)`
              : authSet
                ? `Authentication${environmentNote}: ${authType} (inherited by everything below)`
                : "Authentication (inherited by everything below)";
            return (
              <button
                title={session ? `${label}\n${session.text}` : label}
                aria-label={authSet ? `Authentication set: ${authType}${session ? `. ${session.text}` : ""}` : "Authentication"}
                className={authSet ? `relative block text-violet-400 hover:text-violet-300 ${overrides ? "animate-pulse" : ""}` : actionClass}
                onClick={() =>
                  projectRow
                    ? openAuthDialog("project", projectRow.id, node.name)
                    : collectionRow
                      ? openAuthDialog("collection", collectionRow.id, node.name)
                      : openAuthDialog("folder", folderRow!.id, node.name)
                }
              >
                <KeyRound className="h-3.5 w-3.5" />
                {session && <span className={`absolute -right-1 -top-1 h-2 w-2 rounded-full ring-1 ring-zinc-950 ${SESSION_BADGE[session.level]}`} />}
              </button>
            );
          })()}
          {(!isProjectZ || node.type !== "project") && (
            <button title="Rename" className={actionClass} onClick={() => renameNode(node)}>
              <Pencil className="h-3.5 w-3.5" />
            </button>
          )}
          <button title="Delete" className="hidden text-zinc-500 hover:text-red-400 group-hover:block" onClick={() => deleteNode(node)}>
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
        {open && (
          <div className="ml-4 border-l border-zinc-800 pl-2">
            {kids.map(renderNode)}
            {items.map(renderRequestRow)}
            {shared.map(renderSharedRow)}
            {kids.length === 0 && items.length === 0 && shared.length === 0 && (
              <div className="px-2 py-1 text-xs text-zinc-600">Empty</div>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderRequestConfig = () => (
    <>
      {selectedInstance && selectedRequest && (
        <div className="flex shrink-0 items-center gap-2 border-b border-violet-900/60 bg-violet-950/35 px-3 py-2 text-xs text-violet-200">
          <GitBranch className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 truncate">
            Instance of{" "}
            <strong className="font-medium">{selectedRequest.name}</strong>
          </span>
          <span className="ml-auto flex shrink-0 items-center gap-1 text-[11px] text-violet-300/80">
            <LockKeyhole className="h-3 w-3" /> Method, headers, auth and
            timeout inherited
          </span>
        </div>
      )}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-zinc-800 p-3">
        <Select
          value={editor.method}
          disabled={selectedInstanceId != null}
          onValueChange={(v) =>
            setEditor((s) => ({ ...s, method: v as Method }))
          }
        >
          <SelectTrigger className="h-8 w-28 bg-zinc-900">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {METHODS.map((m) => (
              <SelectItem key={m} value={m}>
                <span className={methodClassName(m)}>{m}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div
          className="relative flex h-8 min-w-0 flex-1 items-center rounded-md border border-input bg-zinc-900"
          style={selectedEnvironment ? { borderColor: `${selectedEnvironment.color}80` } : undefined}
        >
          {selectedEnvironment && (
            // A tag riding on the top border: it covers the line, so its tint sits on an opaque base.
            <span
              title={`Environment: ${selectedEnvironment.name}`}
              style={{
                color: selectedEnvironment.color,
                backgroundImage: `linear-gradient(${selectedEnvironment.color}26, ${selectedEnvironment.color}26)`,
                borderColor: `${selectedEnvironment.color}80`,
              }}
              className="absolute -top-2 left-2 z-10 flex h-3.5 max-w-[40%] items-center gap-1 rounded border bg-zinc-900 px-1 text-[10px] font-medium leading-none"
            >
              <Flag className="h-2.5 w-2.5 shrink-0" />
              <span className="truncate">{selectedEnvironment.name}</span>
            </span>
          )}
          <VariableField
            value={editor.url}
            onChange={(url) => setEditor((state) => ({ ...state, url }))}
            variables={projectVariables}
            ariaLabel="Request URL"
            placeholder={editor.method === "WS" ? "wss://api.example.com/socket" : "https://api.example.com/endpoint"}
            containerClassName="min-w-0 flex-1"
            className="h-8 border-0 bg-transparent font-mono text-sm shadow-none"
            onEnter={handleSend}
          />
        </div>
        <Button
          size="sm"
          variant="outline"
          title={`Last runs of this ${selectedInstance ? "instance" : "API"} (opens Metrics filtered to it)`}
          onClick={() =>
            navigate(
              `/metrics?request=${selectedId}${selectedInstanceId != null ? `&instance=${selectedInstanceId}` : ""}`,
            )
          }
        >
          <History className="h-4 w-4" />
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={handleSave}
          disabled={updateRequest.isPending || updateInstance.isPending}
        >
          Save {selectedInstance ? "instance" : "request"}
        </Button>
        {editor.method !== "WS" && (
          <Button
            size="sm"
            variant="outline"
            title="Send the call and wait for the socket message it causes (Socket tab)"
            className="border-violet-500/40 text-violet-600 hover:bg-violet-500/10 dark:text-violet-300"
            disabled={selectedTargetIsRunning}
            onClick={() => {
              if (listensOnSocket) return handleSend(undefined, true);
              setEditorTab("socket");
              toast.error("Set a Socket URL first");
            }}
          >
            <Radio className="mr-1 h-4 w-4" />
            Send & Listen
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline" title="Copy this request as a cURL command" disabled={curl.isPending}>
              <Copy className="mr-1 h-4 w-4" /> cURL
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="border-zinc-800 bg-zinc-900 text-zinc-100">
            <DropdownMenuItem className="cursor-pointer" onSelect={() => copyAsCurl("cmd")}>Windows (cmd)</DropdownMenuItem>
            <DropdownMenuItem className="cursor-pointer" onSelect={() => copyAsCurl("bash")}>bash / Git Bash</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="flex">
          <Button
            size="sm"
            className={`bg-violet-600 text-white hover:bg-violet-500 ${projectEnvironments.length ? "rounded-r-none" : ""}`}
            title={listensOnSocket ? "Send the HTTP call alone, without the socket" : undefined}
            onClick={() => handleSend()}
            disabled={selectedTargetIsRunning}
          >
            {selectedTargetIsRunning ? (
              <Loader2 className="mr-1 h-4 w-4 animate-spin" />
            ) : (
              <Play className="mr-1 h-4 w-4" />
            )}
            {selectedTargetIsRunning ? "Waiting…" : "Send"}
          </Button>
          {projectEnvironments.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  size="sm"
                  title="Send with another environment"
                  aria-label="Send with another environment"
                  className="rounded-l-none border-l border-violet-800 bg-violet-600 px-1.5 text-white hover:bg-violet-500"
                  disabled={selectedTargetIsRunning}
                >
                  <ChevronDown className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="border-zinc-800 bg-zinc-900 text-zinc-100">
                <DropdownMenuLabel className="text-xs text-zinc-500">Send once with</DropdownMenuLabel>
                {[null, ...projectEnvironments].map((env) => (
                  <DropdownMenuItem key={env?.name ?? ""} className="cursor-pointer" onSelect={() => handleSend(env?.name ?? null)}>
                    <Check className={`mr-2 h-3.5 w-3.5 ${(selectedProject?.activeEnvironment ?? null) === (env?.name ?? null) ? "" : "invisible"}`} />
                    {env && <Flag className="mr-1.5 h-3 w-3" style={{ color: env.color ?? ENVIRONMENT_COLOR }} />}
                    <span className="flex-1">{env?.name ?? "No environment"}</span>
                    {env?.confirmSend && <ShieldAlert className="ml-3 h-3.5 w-3.5 text-amber-400" aria-label="Asks for confirmation" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto border-b border-zinc-800 px-3">
        <Tabs
          key={selectedInstanceId ?? "mother"}
          // WS requests have no Socket tab.
          value={editor.method === "WS" && editorTab === "socket" ? "headers" : editorTab}
          onValueChange={setEditorTab}
          className="flex h-full min-h-0 flex-col"
        >
          <TabsList className="h-9 shrink-0 bg-transparent">
            <TabsTrigger value="headers">Headers</TabsTrigger>
            <TabsTrigger value="body">{editor.method === "WS" ? "Message" : "Body"}</TabsTrigger>
            <TabsTrigger value="auth">Auth</TabsTrigger>
            {editor.method !== "WS" && (
              <TabsTrigger value="socket" className="gap-1.5">
                Socket
                {listensOnSocket && <span className="h-1.5 w-1.5 rounded-full bg-violet-400" />}
              </TabsTrigger>
            )}
          </TabsList>
          <TabsContent
            value="headers"
            className="min-h-0 flex-1 pb-3 data-[state=inactive]:hidden"
          >
            <div className="space-y-1.5">
              {selectedInstance && (
                <p className="flex items-center gap-1.5 text-xs text-zinc-500">
                  <LockKeyhole className="h-3 w-3" /> Headers are inherited from
                  the mother request.
                </p>
              )}
              {editor.headers.map((h, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <input
                    type="checkbox"
                    checked={h.enabled}
                    disabled={selectedInstanceId != null}
                    onChange={(e) =>
                      setHeader(i, { enabled: e.target.checked })
                    }
                    className="accent-violet-500"
                  />
                  <VariableField
                    value={h.key}
                    readOnly={selectedInstanceId != null}
                    variables={projectVariables}
                    ariaLabel={`Header ${i + 1} name`}
                    placeholder="Header"
                    onChange={(key) => setHeader(i, { key })}
                    containerClassName="min-w-0 flex-1"
                    className="h-7 bg-zinc-900 font-mono text-xs"
                  />
                  <VariableField
                    value={h.value}
                    readOnly={selectedInstanceId != null}
                    variables={projectVariables}
                    ariaLabel={`Header ${i + 1} value`}
                    placeholder="Value"
                    onChange={(headerValue) =>
                      setHeader(i, { value: headerValue })
                    }
                    containerClassName="min-w-0 flex-[2]"
                    className="h-7 bg-zinc-900 font-mono text-xs"
                  />
                  <button
                    disabled={selectedInstanceId != null}
                    className="text-zinc-500 hover:text-red-400"
                    onClick={() =>
                      setEditor((s) => ({
                        ...s,
                        headers: s.headers.filter((_, j) => j !== i),
                      }))
                    }
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs"
                disabled={selectedInstanceId != null}
                onClick={() =>
                  setEditor((s) => ({
                    ...s,
                    headers: [
                      ...s.headers,
                      { key: "", value: "", enabled: true },
                    ],
                  }))
                }
              >
                <Plus className="mr-1 h-3 w-3" /> Add header
              </Button>
            </div>
          </TabsContent>
          <TabsContent
            value="body"
            className="min-h-0 flex-1 pb-3 data-[state=inactive]:hidden"
          >
            <div className="mb-2 flex items-center gap-2">
              <Select
                value={editor.bodyType}
                onValueChange={(v) =>
                  setEditor((s) => ({
                    ...s,
                    bodyType: v as EditorState["bodyType"],
                    body:
                      v === "multipart" && s.bodyType !== "multipart"
                        ? "[]"
                        : s.bodyType === "multipart" && v !== "multipart"
                          ? ""
                          : s.body,
                  }))
                }
              >
                <SelectTrigger className="h-7 w-32 bg-zinc-900 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">none</SelectItem>
                  <SelectItem value="json">JSON</SelectItem>
                  <SelectItem value="text">text</SelectItem>
                  {editor.method !== "WS" && (
                    <>
                      <SelectItem value="form">form URL encoded</SelectItem>
                      <SelectItem value="multipart">multipart form-data</SelectItem>
                    </>
                  )}
                </SelectContent>
              </Select>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleBeautifyJson}
                disabled={editor.bodyType !== "json" || !editor.body.trim()}
                title={jsonBodyIsPretty ? "Put the JSON body on one line" : "Beautify JSON body"}
                className="h-7 px-2 text-xs text-zinc-400 hover:text-zinc-100"
              >
                <CodeXml className="h-3.5 w-3.5" />
                {jsonBodyIsPretty ? "Minify JSON" : "Beautify JSON"}
              </Button>
              <label
                className="flex items-center gap-1.5 text-xs text-zinc-500"
                title="Use 0 to keep the request alive until the remote service responds"
              >
                timeout
                <Input
                  type="number"
                  min={0}
                  step={1000}
                  value={editor.timeoutMs}
                  disabled={selectedInstanceId != null}
                  onChange={(e) => {
                    const value = e.currentTarget.valueAsNumber;
                    setEditor((s) => ({
                      ...s,
                      timeoutMs: Number.isFinite(value)
                        ? Math.max(0, value)
                        : 0,
                    }));
                  }}
                  aria-describedby="request-timeout-hint"
                  className="h-7 w-24 bg-zinc-900 text-xs"
                />
                <span id="request-timeout-hint" className="whitespace-nowrap">
                  {editor.method === "WS" ? "ms · 0 = 30 s" : listensOnSocket ? "ms · 0 = none (30 s listening)" : "ms · 0 = no timeout"}
                </span>
              </label>
            </div>
            {editor.method === "WS" && (
              <label className="mb-2 flex items-center gap-2 text-xs text-zinc-500">
                <span className="shrink-0" title="Lightyear connects, sends the message below (set the type to none to send nothing), then times the first reply containing this text">
                  Wait for a reply containing
                </span>
                <VariableField
                  value={editor.wsMatch}
                  onChange={(wsMatch) => setEditor((state) => ({ ...state, wsMatch }))}
                  variables={projectVariables}
                  ariaLabel="Awaited reply text"
                  placeholder="empty = the first message"
                  containerClassName="min-w-0 flex-1"
                  className="h-7 bg-zinc-900 font-mono text-xs"
                  disabled={selectedInstanceId != null}
                />
              </label>
            )}
            {editor.bodyType === "multipart" ? (
              <MultipartBodyEditor
                value={editor.body}
                variables={projectVariables}
                onChange={(body) => setEditor((state) => ({ ...state, body }))}
              />
            ) : (
              <VariableField
                value={editor.body}
                onChange={(body) => setEditor((state) => ({ ...state, body }))}
                variables={projectVariables}
                ariaLabel="Request body"
                multiline
                placeholder={
                  editor.bodyType === "json"
                    ? '{ "key": "{{variableName}}" }'
                    : "Body text — project variables such as {{variableName}} are supported"
                }
                // Drag the bottom-right corner to make the body taller.
                className="h-32 min-h-20 resize-y bg-zinc-900 font-mono text-xs"
                disabled={editor.bodyType === "none"}
              />
            )}
          </TabsContent>
          <TabsContent
            value="socket"
            className="min-h-0 flex-1 space-y-2 pb-3 data-[state=inactive]:hidden"
          >
            <p className="text-xs text-zinc-500">
              Send & Listen connects to this socket, sends the message below (if any), then sends the HTTP call and
              waits for the socket message it should cause; Send is the HTTP call alone. The run succeeds when the call
              answers below 400 and the message arrives before the timeout (Body tab, 0 = 30 s); its latency is the time
              from the call to the message. Collection runs, execution lists and schedules always listen when a socket
              URL is saved.
              {selectedInstance && " These settings are the mother request's."}
            </p>
            {(
              [
                ["wsListenUrl", "Socket URL", "wss://api.example.com/socket · empty = no socket", false],
                ["wsListenMessage", "Message on connect", "optional, e.g. a subscribe message", true],
                ["wsMatch", "Wait for a message containing", "empty = record every message until the timeout", false],
              ] as const
            ).map(([field, label, placeholder, multiline]) => (
              <label key={field} className="flex items-start gap-2 text-xs text-zinc-500">
                <span className="w-44 shrink-0 pt-1.5">{label}</span>
                <VariableField
                  value={editor[field]}
                  onChange={(value) => setEditor((state) => ({ ...state, [field]: value }))}
                  variables={projectVariables}
                  ariaLabel={label}
                  placeholder={placeholder}
                  multiline={multiline}
                  containerClassName="min-w-0 flex-1"
                  className={`${multiline ? "h-9 min-h-9 resize-y" : "h-7"} bg-zinc-900 font-mono text-xs`}
                  disabled={selectedInstanceId != null}
                />
              </label>
            ))}
          </TabsContent>
          <TabsContent
            value="auth"
            className="min-h-0 flex-1 pb-3 data-[state=inactive]:hidden"
          >
            <div className="flex flex-wrap items-start gap-3">
              <Select
                value={editor.authType}
                disabled={selectedInstanceId != null}
                onValueChange={(v) =>
                  setEditor((s) => ({
                    ...s,
                    authType: v as EditorState["authType"],
                  }))
                }
              >
                <SelectTrigger className="h-8 w-56 bg-zinc-900">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="inherit">Inherit from parent</SelectItem>
                  <SelectItem value="none">No auth</SelectItem>
                  <SelectItem value="basic">
                    Basic (username/password)
                  </SelectItem>
                  <SelectItem value="bearer">Bearer token</SelectItem>
                  <SelectItem value="entra">Microsoft Entra SSO</SelectItem>
                </SelectContent>
              </Select>
              {editor.authType === "inherit" && (
                <p className="w-full text-xs text-zinc-500">
                  The closest parent (folder → collection → project) with an
                  auth config will be used. Set one via the key icon in the
                  sidebar.
                </p>
              )}
              {editor.authType === "basic" && (
                <>
                  <VariableField
                    value={editor.basicUsername}
                    readOnly={selectedInstanceId != null}
                    onChange={(basicUsername) =>
                      setEditor((s) => ({
                        ...s,
                        basicUsername,
                      }))
                    }
                    variables={projectVariables}
                    ariaLabel="Basic authentication username"
                    placeholder="Username"
                    containerClassName="min-w-0 flex-1"
                    className="h-8 bg-zinc-900 font-mono text-xs"
                  />
                  <VariableField
                    value={editor.basicPassword}
                    readOnly={selectedInstanceId != null}
                    onChange={(basicPassword) =>
                      setEditor((s) => ({
                        ...s,
                        basicPassword,
                      }))
                    }
                    variables={projectVariables}
                    ariaLabel="Basic authentication password"
                    placeholder="Password"
                    containerClassName="min-w-0 flex-1"
                    className="h-8 bg-zinc-900 font-mono text-xs"
                    secret
                  />
                </>
              )}
              {editor.authType === "bearer" && (
                <VariableField
                  value={editor.bearerToken}
                  readOnly={selectedInstanceId != null}
                  onChange={(bearerToken) =>
                    setEditor((s) => ({
                      ...s,
                      bearerToken,
                    }))
                  }
                  variables={projectVariables}
                  ariaLabel="Bearer token"
                  placeholder="Bearer token or {{variableName}}"
                  containerClassName="min-w-0 flex-1"
                  className="h-8 bg-zinc-900 font-mono text-xs"
                  secret
                />
              )}
              {editor.authType === "entra" && (
                <div className="min-w-0 flex-1">
                  <VariableField
                    value={editor.authScope}
                    readOnly={selectedInstanceId != null}
                    onChange={(authScope) =>
                      setEditor((s) => ({
                        ...s,
                        authScope,
                      }))
                    }
                    variables={projectVariables}
                    ariaLabel="Microsoft Entra authentication scope"
                    placeholder="Scope override or {{variableName}}"
                    className="h-8 w-full bg-zinc-900 font-mono text-xs"
                  />
                  <p className="mt-1 text-xs text-zinc-500">
                    A token is fetched from your Entra tenant (client
                    credentials) and attached as{" "}
                    <code>Authorization: Bearer …</code>.
                  </p>
                </div>
              )}
              {(editor.method === "WS" || editor.wsListenUrl.trim() !== "") && (
                <>
                  <label
                    className="flex w-full items-center gap-2 text-xs text-zinc-400"
                    title="For servers that read the socket's token from the URL, as SignalR does. Works with Bearer and Entra, set here or inherited."
                  >
                    <input
                      type="checkbox"
                      checked={editor.wsTokenInUrl}
                      disabled={selectedInstanceId != null}
                      onChange={(e) => setEditor((s) => ({ ...s, wsTokenInUrl: e.target.checked }))}
                      className="accent-violet-500"
                    />
                    Also send the token in the socket URL as <code>?access_token=…</code>
                  </label>
                  <label
                    className="flex w-full items-center gap-2 text-xs text-zinc-400"
                    title="Before every connection, POST <socket URL>/negotiate with this authentication and connect with the one-use id it returns (Azure SignalR Service redirects are followed). Any id already in the URL is replaced."
                  >
                    <input
                      type="checkbox"
                      checked={editor.wsSignalR}
                      disabled={selectedInstanceId != null}
                      onChange={(e) => setEditor((s) => ({ ...s, wsSignalR: e.target.checked }))}
                      className="accent-violet-500"
                    />
                    SignalR: negotiate first and connect with a fresh <code>?id=…</code>
                  </label>
                </>
              )}
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </>
  );
  const renderApiDashboard = () => {
    const m = requestMetricsQuery.data;
    if (!m || m.totalCalls === 0) {
      if (requestMetricsQuery.isLoading) {
        return (
          <div className="flex h-full items-center justify-center gap-2 text-xs text-zinc-500">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading metrics…
          </div>
        );
      }
      return (
        <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
          <BarChart3 className="h-7 w-7 text-zinc-700" />
          <div className="max-w-full text-sm text-zinc-500">
            No runs recorded for this{" "}
            {selectedInstance ? "instance" : "request"} yet — press{" "}
            <span className="text-violet-400">Send</span> to execute it and its
            KPIs will appear here.
          </div>
        </div>
      );
    }
    const cls = m.statusClasses;
    const statusChips = [
      { label: "2xx", count: cls.s2xx, cls: "text-emerald-400" },
      { label: "3xx", count: cls.s3xx, cls: "text-sky-400" },
      { label: "4xx", count: cls.s4xx, cls: "text-amber-400" },
      { label: "5xx", count: cls.s5xx, cls: "text-red-400" },
      {
        label: "Network errors",
        count: cls.networkError,
        cls: "text-zinc-400",
      },
    ].filter((c) => c.count > 0);
    const fmtTime = (d: Date | null) =>
      d
        ? new Date(d).toLocaleString(undefined, {
            dateStyle: "medium",
            timeStyle: "medium",
          })
        : "—";
    const StatsColumn = () => (
      <div className="w-full space-y-3">
        {m.lastRunAt != null && (
          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <span className="text-zinc-500">Latest run:</span>
            <Badge
              variant="outline"
              className={`font-mono ${statusClassName(m.lastStatus)}`}
            >
              {m.lastStatus ?? "ERR"}
            </Badge>
            <span>{fmtTime(m.lastRunAt)}</span>
            <span className="text-zinc-600">·</span>
            <span>
              {m.lastLatencyMs != null ? formatMs(m.lastLatencyMs) : "—"}
            </span>
          </div>
        )}
        <div className="grid grid-cols-2 gap-2">
          <div
            className="rounded-md border border-zinc-800 bg-zinc-900 p-2.5"
            title="Average, minimum, and maximum latency use HTTP 200 responses only."
          >
            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Runs
            </div>
            <div className="mt-0.5 text-xl font-bold text-zinc-100">
              {m.totalCalls}
            </div>
            <div className="text-[10px] text-zinc-500">
              ok {m.okCalls} · failed {m.failCalls}
            </div>
          </div>
          <div
            className="rounded-md border border-zinc-800 bg-zinc-900 p-2.5"
            title="Latency percentiles use HTTP 200 responses only."
          >
            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Success rate
            </div>
            <div
              className={`mt-0.5 text-xl font-bold ${
                m.successRatePct >= 90
                  ? "text-emerald-400"
                  : m.successRatePct >= 70
                    ? "text-amber-400"
                    : "text-red-400"
              }`}
            >
              {m.successRatePct}%
            </div>
            <div className="text-[10px] text-zinc-500">status &lt; 400</div>
          </div>
          <div className="rounded-md border border-zinc-800 bg-zinc-900 p-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Avg latency
            </div>
            <div className="mt-0.5 text-xl font-bold text-zinc-100">
              {formatMs(m.latency.avgMs)}
            </div>
            <div className="text-[10px] text-zinc-500">
              min {formatMs(m.latency.minMs)} · max {formatMs(m.latency.maxMs)}
            </div>
          </div>
          <div className="rounded-md border border-zinc-800 bg-zinc-900 p-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Latency percentiles
            </div>
            <div className="mt-0.5 text-xl font-bold text-zinc-100">
              {formatMs(m.latency.p95Ms)}
            </div>
            <div className="text-[10px] text-zinc-500">
              p50 {formatMs(m.latency.p50Ms)}
            </div>
          </div>
        </div>
        {statusChips.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Status:
            </span>
            {statusChips.map((c) => (
              <span
                key={c.label}
                className="rounded bg-zinc-900 px-1.5 py-0.5 text-[10px] font-semibold ring-1 ring-inset ring-zinc-800"
              >
                <span className={c.cls}>{c.label}</span>{" "}
                <span className="text-zinc-400">{c.count}</span>
              </span>
            ))}
            {m.statusCodes.slice(0, 6).map((sc) => (
              <span
                key={sc.code}
                title={`HTTP ${sc.code}`}
                className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ring-1 ring-inset ring-zinc-800 ${statusClassName(sc.code)}`}
              >
                {sc.code} × {sc.count}
              </span>
            ))}
          </div>
        )}
        <div>
          <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Run history ({m.history.length})
          </div>
          <div className="space-y-0.5">
            {m.history.map((r) => {
              const isFailure = r.statusCode == null || r.statusCode >= 400;
              const isExpanded = expandedHistoryRunId === r.id;
              const requestHeaderCount = Object.keys(
                r.requestHeaders ?? {},
              ).length;
              const responseHeaderCount = Object.keys(
                r.responseHeaders ?? {},
              ).length;
              return (
                <div
                  key={r.id}
                  className="overflow-hidden rounded-md border border-zinc-800/70 bg-zinc-900/50"
                >
                  <div className="flex items-center gap-2 px-2 py-1 text-xs">
                    <span className="w-44 shrink-0 font-mono text-[10px] text-zinc-500">
                      {fmtTime(r.createdAt)}
                    </span>
                    <Badge
                      variant="outline"
                      className={`w-12 shrink-0 justify-center font-mono ${statusClassName(r.statusCode)}`}
                    >
                      {r.statusCode ?? "ERR"}
                    </Badge>
                    <span className="w-16 shrink-0 text-right font-mono text-zinc-300">
                      {formatMs(r.latencyMs)}
                    </span>
                    <span className="w-14 shrink-0 text-right font-mono text-zinc-400">
                      {formatBytes(r.responseSize)}
                    </span>
                    {r.error ? (
                      <span
                        className="min-w-0 flex-1 truncate font-mono text-red-400/90"
                        title={r.error}
                      >
                        {r.error}
                      </span>
                    ) : (
                      <span className="min-w-0 flex-1 text-zinc-600">
                        {isFailure ? "HTTP failure" : "—"}
                      </span>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 shrink-0 gap-1 px-1.5 text-[10px] text-zinc-300 hover:text-zinc-50"
                      onClick={() =>
                        setExpandedHistoryRunId(isExpanded ? null : r.id)
                      }
                      aria-expanded={isExpanded}
                    >
                      {isExpanded ? (
                        <ChevronDown className="h-3 w-3" />
                      ) : (
                        <ChevronRight className="h-3 w-3" />
                      )}
                      Inspect
                    </Button>
                  </div>
                  {isExpanded && (
                    <div className="border-t border-zinc-800 bg-zinc-950/40 px-3 py-2.5">
                      {r.error && (
                        <div className="mb-2 rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-2 text-xs text-red-200">
                          {r.error}
                        </div>
                      )}
                      <Tabs defaultValue="request-headers">
                        <TabsList className="h-8 w-fit bg-zinc-900">
                          <TabsTrigger
                            value="request-headers"
                            className="text-xs"
                          >
                            Request headers
                            {requestHeaderCount > 0 && (
                              <span className="ml-1.5 rounded bg-zinc-700 px-1 text-[10px]">
                                {requestHeaderCount}
                              </span>
                            )}
                          </TabsTrigger>
                          <TabsTrigger
                            value="response-body"
                            className="text-xs"
                          >
                            Response
                          </TabsTrigger>
                          <TabsTrigger
                            value="response-headers"
                            className="text-xs"
                          >
                            Response headers
                            {responseHeaderCount > 0 && (
                              <span className="ml-1.5 rounded bg-zinc-700 px-1 text-[10px]">
                                {responseHeaderCount}
                              </span>
                            )}
                          </TabsTrigger>
                          <TabsTrigger value="curl" className="text-xs">
                            cURL
                          </TabsTrigger>
                        </TabsList>
                        <TabsContent value="request-headers" className="mt-2">
                          <div className="max-h-64 overflow-auto rounded-md border border-zinc-800 bg-zinc-900">
                            <div className="p-3 font-mono text-xs leading-relaxed">
                              {requestHeaderCount > 0 ? (
                                <>
                                  <p className="mb-2 font-sans text-[11px] text-zinc-500">
                                    Captured when this run was sent. Secret
                                    values are redacted.
                                  </p>
                                  {Object.entries(r.requestHeaders ?? {}).map(
                                    ([k, v]) => (
                                      <div key={k} className="flex gap-2">
                                        <span className="shrink-0 text-sky-400">
                                          {k}:
                                        </span>
                                        <span className="break-all text-zinc-300">
                                          {v}
                                        </span>
                                      </div>
                                    ),
                                  )}
                                </>
                              ) : (
                                <span className="text-zinc-600">
                                  This run predates request-header capture.
                                </span>
                              )}
                            </div>
                          </div>
                        </TabsContent>
                        <TabsContent value="response-body" className="mt-2">
                          <div className="max-h-64 overflow-auto rounded-md border border-zinc-800 bg-zinc-900">
                            <pre className="whitespace-pre-wrap break-words p-3 font-mono text-xs leading-relaxed text-zinc-300">
                              {prettyBody(r.responseSnippet) ||
                                "(no response body was received)"}
                            </pre>
                          </div>
                        </TabsContent>
                        <TabsContent value="response-headers" className="mt-2">
                          <div className="max-h-64 overflow-auto rounded-md border border-zinc-800 bg-zinc-900">
                            <div className="p-3 font-mono text-xs leading-relaxed">
                              {responseHeaderCount > 0 ? (
                                Object.entries(r.responseHeaders ?? {}).map(
                                  ([k, v]) => (
                                    <div key={k} className="flex gap-2">
                                      <span className="shrink-0 text-sky-400">
                                        {k}:
                                      </span>
                                      <span className="break-all text-zinc-300">
                                        {v}
                                      </span>
                                    </div>
                                  ),
                                )
                              ) : (
                                <span className="text-zinc-600">
                                  (no response headers)
                                </span>
                              )}
                            </div>
                          </div>
                        </TabsContent>
                        <TabsContent value="curl" className="mt-2">
                          {(() => {
                            const command = recordedCallAsCurl(r, historyCurlShell);
                            return (
                              <div className="rounded-md border border-zinc-800 bg-zinc-900">
                                <div className="flex items-center gap-1 border-b border-zinc-800 px-2 py-1.5">
                                  <span className="mr-auto font-sans text-[11px] text-zinc-500">
                                    The call as sent. Secret headers are redacted.
                                  </span>
                                  {(["bash", "cmd"] as const).map((shell) => (
                                    <Button
                                      key={shell}
                                      type="button"
                                      size="sm"
                                      variant={historyCurlShell === shell ? "secondary" : "ghost"}
                                      className="h-6 px-2 text-[10px]"
                                      onClick={() => setHistoryCurlShell(shell)}
                                    >
                                      {shell === "bash" ? "bash" : "Windows (cmd)"}
                                    </Button>
                                  ))}
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-6 gap-1 px-2 text-[10px]"
                                    onClick={() =>
                                      navigator.clipboard.writeText(command).then(
                                        () => toast.success("cURL command copied"),
                                        () => toast.error("Could not copy to the clipboard"),
                                      )
                                    }
                                  >
                                    <Copy className="h-3 w-3" /> Copy
                                  </Button>
                                </div>
                                <div className="max-h-64 overflow-auto">
                                  <pre className="whitespace-pre-wrap break-all p-3 font-mono text-xs leading-relaxed text-zinc-300">
                                    {command}
                                  </pre>
                                </div>
                              </div>
                            );
                          })()}
                        </TabsContent>
                      </Tabs>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );

    return (
      <div className="flex h-full w-full">
        {/* Left: latency chart */}
        <div className="flex h-full w-1/2 flex-col border-r border-zinc-800 p-3">
          <div className="mb-1 flex items-start justify-between gap-2">
            <div className="pt-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Latency over time
            </div>
            <AsymptoteControls
              state={requestLatencyAsymptote}
              globalState={globalAsymptote}
              availableTimestamps={chartData.map((point) => point.t)}
              extraControls={chartViewport.controls}
            />
          </div>
          <div
            className={`relative min-h-0 flex-1 ${requestLatencyAsymptote.placing ? "cursor-crosshair" : ""}`}
            onWheel={chartViewport.onWheel}
            {...chartViewport.zoomHandlers}
          >
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartViewport.visible} onClick={requestLatencyAsymptote.onChartClick}>
                <XAxis
                  dataKey="t"
                  type="number"
                  domain={["dataMin", "dataMax"]}
                  tickFormatter={(t) =>
                    new Date(t).toLocaleString([], {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })
                  }
                  stroke="#52525b"
                  fontSize={11}
                />
                <YAxis stroke="#52525b" fontSize={11} tickFormatter={(v) => `${v}ms`} />
                <RTooltip
                  contentStyle={{
                    background: "#131429",
                    border: "1px solid #2e315e",
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                  labelFormatter={(t) => new Date(Number(t)).toLocaleString()}
                />
                {renderTimeAsymptoteLines(requestLatencyAsymptote, "chart", chartViewport.bounds)}
                {renderTimeAsymptoteLines(globalAsymptote, "global", chartViewport.bounds)}
                <Line type="monotone" dataKey="latencyMs" stroke="#818cf8" strokeWidth={1.5} dot={false} />
              </LineChart>
            </ResponsiveContainer>
            <ChartZoomSelection selection={chartViewport.selection} />
          </div>
        </div>

        {/* Right: stats */}
        <div className="h-full w-1/2 overflow-y-auto p-3">
          <StatsColumn />
        </div>
      </div>
    );
  };

  return (
    <div
      className="flex h-full w-full"
      onDragOver={() => {
        // Reachable only when no drop target stopped propagation — hovering
        // an invalid area should clear any leftover highlight.
        if (dragItem) setDropTarget(null);
      }}
    >
      <SplitPane
        direction="horizontal"
        storageKey="aw.main.v2"
        defaultPct={20}
        minPct={13}
        maxPct={45}
        className="min-w-0 flex-1 w-full"
      >
        {/* Collections sidebar */}
        <div data-pz-shell data-ly-collapse className="flex h-full flex-col border-r border-zinc-800 bg-zinc-900">
          <div className="flex items-center justify-between border-b border-zinc-800 px-3 py-2.5">
            <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Projects
            </span>
            <div className="flex items-center">
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                title="New request from curl command"
                onClick={() => {
                  setCurlInstanceRequest(null);
                  setCurlOpen(true);
                }}
              >
                <Terminal className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                title="Import collections from JSON"
                onClick={() => {
                  setImportProjectId("none");
                  setImportOpen(true);
                }}
              >
                <Upload className="h-4 w-4" />
              </Button>
              {isProjectZ ? (
                <Button
                  asChild
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  title="Manage projects in Project Z"
                >
                  <a href="/projects">
                    <Briefcase className="h-4 w-4" />
                  </a>
                </Button>
              ) : (
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  title="New project"
                  aria-label="New project"
                  onClick={() => createNode(null, "project")}
                >
                  <Plus className="h-4 w-4" />
                </Button>
              )}
            </div>
          </div>
          {isProjectZ && (
            <label
              className="flex cursor-pointer items-center gap-1.5 border-b border-zinc-800 px-3 py-1.5 text-[11px] text-zinc-400"
              title="Also list the other Project Z apps' items"
            >
              <input
                type="checkbox"
                checked={othersOn}
                onChange={(event) => {
                  setShowOthers(event.target.checked);
                  setOthersOn(event.target.checked);
                }}
                className="accent-violet-500"
              />
              Show other apps' items
            </label>
          )}
          {picked.size > 1 && (
            <div className="flex items-center gap-2 border-b border-violet-900/60 bg-violet-950/40 px-3 py-1.5 text-xs text-violet-200">
              <span className="flex-1">{picked.size} selected</span>
              <Button size="sm" variant="ghost" className="h-6 px-2 text-xs text-red-300 hover:text-red-200" onClick={deletePicked}>
                <Trash2 className="mr-1 h-3 w-3" />
                Delete
              </Button>
              <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={clearPicked}>
                Clear
              </Button>
            </div>
          )}
          {/* Radix wraps content in a display:table div that grows to the widest row; block keeps rows (and their
              right-hand flag and actions) within the sidebar so names truncate. */}
          <ScrollArea className="min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:!block">
            <div
              className="select-none p-2 outline-none"
              tabIndex={-1}
              onKeyDown={(event) => {
                if (!event.currentTarget.contains(event.target as Node) || picked.size === 0) return;
                if (event.key === "Delete") {
                  event.preventDefault();
                  deletePicked();
                } else if (event.key === "Escape") clearPicked();
              }}
            >
              {treeQuery.isSuccess && treeNodesList.length === 0 && (
                <div className="px-2 py-6 text-center text-sm text-zinc-500">
                  {isProjectZ ? (
                    <p>No projects yet. Create one in Project Z › Projects.</p>
                  ) : (
                    <>
                      <p className="mb-3">No projects yet.</p>
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1.5"
                        onClick={() => createNode(null, "project")}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        New project
                      </Button>
                    </>
                  )}
                </div>
              )}
              {childNodes(null).map(renderNode)}
              {unfiledRequests.length > 0 && (
                <div className="mt-1 border-t border-zinc-800/70 pt-1.5">
                  <div className="flex items-center gap-1.5 px-1.5 py-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Unfiled requests</span>
                    <span className="text-[10px] text-zinc-600">{unfiledRequests.length}</span>
                  </div>
                  {unfiledRequests.map(renderRequestRow)}
                </div>
              )}
            </div>
          </ScrollArea>
        </div>

        {/* Editor + response */}
        <div className="flex h-full w-full min-w-0 flex-col">
          {selectedRequest ? (
            <SplitPane
              direction="vertical"
              storageKey="aw.v3.editor"
              defaultPct={33}
              minPct={15}
              maxPct={70}
              className="min-h-0 flex-1"
            >
              <div className="flex h-full min-h-0 w-full flex-col overflow-hidden">
                {renderRequestConfig()}
              </div>

              {/* Response and API dashboard, vertically resizable */}
              <SplitPane
                direction="vertical"
                storageKey="aw.v3.output"
                defaultPct={50}
                minPct={15}
                maxPct={85}
                className="min-h-0 flex-1 w-full"
              >
                <div className="flex h-full w-full flex-col p-3">
                  <div className="mb-2 flex items-center gap-2 text-xs text-zinc-500">
                    <Send className="h-3.5 w-3.5" /> Response
                  </div>
                  {lastResponse ? (
                    <div className="flex min-h-0 flex-1 flex-col gap-2">
                      <div className="flex items-center gap-3">
                        <Badge
                          variant="outline"
                          className={`font-mono ${statusClassName(lastResponse.statusCode)}`}
                        >
                          {lastResponse.statusCode ?? "ERR"}
                        </Badge>
                        <span className="text-xs text-zinc-400">
                          {formatMs(lastResponse.latencyMs)}
                        </span>
                        <span className="text-xs text-zinc-400">
                          {formatBytes(lastResponse.responseSize)}
                        </span>
                        {lastResponse.responseHeaders?.["ws-http-ms"] && lastResponse.responseHeaders["ws-reply-ms"] ? (
                          <span className="text-xs text-zinc-500" title="Socket listening: HTTP response time, then the time from sending the call to the awaited socket message">
                            HTTP {formatMs(Number(lastResponse.responseHeaders["ws-http-ms"]))} · socket message{" "}
                            {formatMs(Number(lastResponse.responseHeaders["ws-reply-ms"]))} · connect{" "}
                            {formatMs(Number(lastResponse.responseHeaders["ws-connect-ms"]))} ·{" "}
                            {lastResponse.responseHeaders["ws-messages-received"]} received
                          </span>
                        ) : lastResponse.responseHeaders?.["ws-reply-ms"] && (
                          <span className="text-xs text-zinc-500" title="WebSocket timings: handshake, first message after sending, awaited reply after sending">
                            connect {formatMs(Number(lastResponse.responseHeaders["ws-connect-ms"]))} · first message{" "}
                            {formatMs(Number(lastResponse.responseHeaders["ws-first-message-ms"]))} · reply{" "}
                            {formatMs(Number(lastResponse.responseHeaders["ws-reply-ms"]))} ·{" "}
                            {lastResponse.responseHeaders["ws-messages-received"]} received
                          </span>
                        )}
                      </div>
                      {lastResponse.error && (
                        <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                          {lastResponse.error}
                        </div>
                      )}
                      <Tabs
                        defaultValue="body"
                        className="flex min-h-0 flex-1 flex-col"
                      >
                        <TabsList className="h-8 w-fit bg-zinc-900">
                          <TabsTrigger value="body" className="text-xs">
                            Body
                          </TabsTrigger>
                          <TabsTrigger value="headers" className="text-xs">
                            Headers
                            {lastResponse.responseHeaders && (
                              <span className="ml-1.5 rounded bg-zinc-700 px-1 text-[10px]">
                                {
                                  Object.keys(lastResponse.responseHeaders)
                                    .length
                                }
                              </span>
                            )}
                          </TabsTrigger>
                          {socketLog && (
                            <TabsTrigger value="socket" className="text-xs">
                              Socket
                              <span className="ml-1.5 rounded bg-zinc-700 px-1 text-[10px]">{socketLog.length}</span>
                            </TabsTrigger>
                          )}
                        </TabsList>
                        <TabsContent
                          value="body"
                          className="mt-2 min-h-0 flex-1 data-[state=inactive]:hidden"
                        >
                          <ScrollArea className="h-full rounded-md border border-zinc-800 bg-zinc-900">
                            <pre className="p-3 font-mono text-xs leading-relaxed text-zinc-300">
                              {prettyBody(lastResponse.responseSnippet) ||
                                "(empty body)"}
                            </pre>
                          </ScrollArea>
                        </TabsContent>
                        <TabsContent
                          value="headers"
                          className="mt-2 min-h-0 flex-1 data-[state=inactive]:hidden"
                        >
                          <ScrollArea className="h-full rounded-md border border-zinc-800 bg-zinc-900">
                            <div className="p-3 font-mono text-xs leading-relaxed">
                              {lastResponse.responseHeaders &&
                              Object.keys(lastResponse.responseHeaders).length >
                                0 ? (
                                Object.entries(
                                  lastResponse.responseHeaders,
                                ).map(([k, v]) => (
                                  <div key={k} className="flex gap-2">
                                    <span className="shrink-0 text-sky-400">
                                      {k}:
                                    </span>
                                    <span className="break-all text-zinc-300">
                                      {v}
                                    </span>
                                  </div>
                                ))
                              ) : (
                                <span className="text-zinc-600">
                                  (no response headers)
                                </span>
                              )}
                            </div>
                          </ScrollArea>
                        </TabsContent>
                        {socketLog && (
                          <TabsContent
                            value="socket"
                            className="mt-2 min-h-0 flex-1 data-[state=inactive]:hidden"
                          >
                            <ScrollArea className="h-full rounded-md border border-zinc-800 bg-zinc-900">
                              <div className="py-1.5 font-mono text-xs">
                                {socketLog.map((entry, index) => (
                                  <div key={index} className="flex gap-3 px-3 py-0.5">
                                    <span className="w-16 shrink-0 text-right text-violet-400" title="Time since the socket opened and the message (or HTTP call) was sent">
                                      +{formatMs(entry.atMs)}
                                    </span>
                                    <span className="whitespace-pre-wrap break-all text-zinc-300">{entry.data}</span>
                                  </div>
                                ))}
                              </div>
                            </ScrollArea>
                          </TabsContent>
                        )}
                      </Tabs>
                    </div>
                  ) : selectedTargetIsRunning ? (
                    <div className="flex min-h-0 flex-1 flex-col items-center justify-center rounded-md border border-dashed border-violet-500/40 text-center text-sm text-violet-300">
                      <Loader2 className="mb-2 h-5 w-5 animate-spin" />
                      Waiting for this{" "}
                      {selectedInstance ? "instance" : "request"} to respond…
                    </div>
                  ) : (
                    <div className="flex min-h-0 flex-1 flex-col items-center justify-center rounded-md border border-dashed border-zinc-800 text-center text-sm text-zinc-600">
                      <Send className="mb-2 h-5 w-5 text-zinc-700" />
                      Press Send to execute this{" "}
                      {selectedInstance ? "instance" : "request"}
                    </div>
                  )}
                </div>

                {/* API dashboard panel */}
                <div className="flex h-full w-full flex-col border-t border-zinc-800">
                  <div className="flex items-center gap-2 border-b border-zinc-800 px-3 py-2">
                    <BarChart3 className="h-3.5 w-3.5 text-violet-400" />
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                      {selectedInstance
                        ? "Instance dashboard"
                        : "API dashboard"}
                    </span>
                    {requestMetricsQuery.isFetching && (
                      <Loader2 className="h-3 w-3 animate-spin text-zinc-600" />
                    )}
                    <button
                      className="ml-auto text-[11px] text-zinc-500 hover:text-zinc-300"
                      onClick={() =>
                        navigate(
                          `/metrics?request=${selectedId}${selectedInstanceId != null ? `&instance=${selectedInstanceId}` : ""}`,
                        )
                      }
                    >
                      Open in Metrics →
                    </button>
                  </div>
                  <div className="min-h-0 flex-1 overflow-hidden">
                    {renderApiDashboard()}
                  </div>
                </div>
              </SplitPane>
            </SplitPane>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-8 text-center text-sm text-zinc-500">
              <img
                src={assetUrl("brand/lightyear-logo.png")}
                alt="Lightyear"
                className="h-20 w-20 object-contain"
              />
              <div>
                <div className="text-base font-semibold text-zinc-200">Lightyear <span className="text-xs font-mono text-violet-400">LY</span></div>
                <p className="mt-1 text-sm text-zinc-500">
                  Select a request from the sidebar, or create a project with the + button.
                </p>
              </div>
            </div>
          )}
        </div>
      </SplitPane>

      <Dialog
        open={curlOpen}
        onOpenChange={(open) => {
          setCurlOpen(open);
          if (!open) setCurlInstanceRequest(null);
        }}
      >
        <DialogContent className="border-zinc-800 bg-zinc-950 text-zinc-100 sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {curlInstanceRequest
                ? `New instance of ${curlInstanceRequest.name} from cURL`
                : "New request from cURL"}
            </DialogTitle>
            <DialogDescription className="text-zinc-500">
              {curlInstanceRequest
                ? "The URL, body, body type, and suggested name are extracted. Method, headers, authentication, and timeout remain inherited from the mother request."
                : "Paste a cURL command — method, URL, headers, body and bearer auth are extracted automatically."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <Textarea
              value={curlText}
              onChange={(e) => {
                const nextCurl = e.target.value;
                setCurlText(nextCurl);
                if (!curlNameEdited) setCurlName(requestNameFromCurl(nextCurl));
              }}
              placeholder={
                "curl -X POST https://api.example.com/pets \\\n  -H 'Content-Type: application/json' \\\n  -d '{\"name\": \"Rex\"}'"
              }
              className="h-44 bg-zinc-900 font-mono text-xs"
            />
            <div className="space-y-1.5">
              <span className="block text-xs text-zinc-500">
                {curlInstanceRequest ? "Instance name" : "Request name"}
                <span className="text-zinc-600">
                  {" "}
                  (pre-filled from the final URL path; you can edit it)
                </span>
              </span>
              <Input
                value={curlName}
                onChange={(e) => {
                  setCurlNameEdited(true);
                  setCurlName(e.target.value);
                }}
                placeholder="e.g. Cars"
                className="h-9 w-full bg-zinc-900 font-mono text-sm"
              />
            </div>
            {!curlInstanceRequest && (
              <div className="space-y-1.5">
                <span className="block text-xs text-zinc-500">Collection</span>
                <TreeSelect
                  placeholder="Select collection…"
                  label={(collectionsQuery.data ?? []).find((c) => String(c.id) === curlCollectionId)?.name}
                  mode="node"
                  nodeTypes={["collection", "view"]}
                  remember="ly.import-pick.collapsed"
                  value={[(collectionsQuery.data ?? []).find((c) => String(c.id) === curlCollectionId)?.nodeId ?? ""].filter(Boolean)}
                  onChange={([nodeId]) => setCurlCollectionId(String((collectionsQuery.data ?? []).find((c) => nodeId && c.nodeId === nodeId)?.id ?? ""))}
                />
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setCurlOpen(false);
                  setCurlInstanceRequest(null);
                }}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="bg-violet-600 text-white hover:bg-violet-500"
                disabled={
                  !curlText.trim() ||
                  (!curlInstanceRequest && !curlCollectionId) ||
                  importCurl.isPending ||
                  importCurlInstance.isPending
                }
                onClick={() => {
                  if (curlInstanceRequest) {
                    importCurlInstance.mutate({
                      curl: curlText,
                      requestId: curlInstanceRequest.id,
                      name: curlName.trim() || undefined,
                    });
                  } else {
                    importCurl.mutate({
                      curl: curlText,
                      collectionId: Number(curlCollectionId),
                      folderId: curlFolderId,
                      name: curlName.trim() || undefined,
                    });
                  }
                }}
              >
                {(importCurl.isPending || importCurlInstance.isPending) && (
                  <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                )}
                {curlInstanceRequest ? "Create instance" : "Create request"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="border-zinc-800 bg-zinc-950 text-zinc-100 sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Import APIs</DialogTitle>
            <DialogDescription className="text-zinc-500">
              Paste or load an OpenAPI 3.x spec (JSON or YAML), a Postman v2.x
              collection, or the native format (
              <code>{'{ "name": ..., "requests": [...] }'}</code>).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Input
              type="file"
              accept=".json,.yaml,.yml,application/json"
              className="h-9 bg-zinc-900 text-xs file:mr-3 file:rounded file:border-0 file:bg-zinc-800 file:px-3 file:py-1 file:text-zinc-200"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (file) setImportText(await file.text());
              }}
            />
            <Textarea
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder='{"openapi": "3.0.1", "info": {"title": "My API"}, "paths": {...}}'
              className="h-64 bg-zinc-900 font-mono text-xs"
            />
            <div className="flex items-center gap-2">
              <span className="shrink-0 text-xs text-zinc-500">
                Place into project:
              </span>
              <TreeSelect
                className="w-64"
                placeholder="No project (ungrouped)"
                label={projectsData.find((p) => String(p.id) === importProjectId)?.name}
                mode="node"
                nodeTypes={["project"]}
                value={[projectsData.find((p) => String(p.id) === importProjectId)?.nodeId ?? ""].filter(Boolean)}
                onChange={([nodeId]) => setImportProjectId(String(projectsData.find((p) => nodeId && p.nodeId === nodeId)?.id ?? "none"))}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setImportOpen(false)}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="bg-violet-600 text-white hover:bg-violet-500"
                disabled={!importText.trim() || importJson.isPending}
                onClick={() => {
                  const projectId =
                    importProjectId === "none" ? null : Number(importProjectId);
                  importJson.mutate({ json: importText, projectId });
                }}
              >
                {importJson.isPending && (
                  <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                )}
                Import
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {payloadInstanceRequest && (
        <PayloadInstanceDialog
          open={payloadInstanceRequest != null}
          request={payloadInstanceRequest}
          creating={createInstance.isPending || createInstances.isPending}
          onOpenChange={(open) => {
            if (!open) setPayloadInstanceRequest(null);
          }}
          onCreateMany={(instances) =>
            createInstances.mutate(
              { requestId: payloadInstanceRequest.id, instances },
              { onSuccess: () => setPayloadInstanceRequest(null) },
            )
          }
          onCreate={(body, name, selectionSummary) =>
            createInstance.mutate(
              { requestId: payloadInstanceRequest.id, body, name, selectionSummary },
              { onSuccess: () => setPayloadInstanceRequest(null) },
            )
          }
        />
      )}

      <NamePromptDialog
        key={nameDialogNonce}
        open={nameDialog != null}
        title={nameDialog?.title ?? ""}
        description={nameDialog?.description}
        label={nameDialog?.label ?? "Name"}
        placeholder={nameDialog?.placeholder}
        initialValue={nameDialog?.initial ?? ""}
        submitLabel={nameDialog?.submitLabel}
        onCancel={() => setNameDialog(null)}
        onSubmit={(value) => {
          const d = nameDialog;
          setNameDialog(null);
          d?.onSubmit(value);
        }}
      />
      <ConfirmDialog
        open={confirmDialog != null}
        title={confirmDialog?.title ?? ""}
        description={confirmDialog?.description}
        confirmLabel={confirmDialog?.confirmLabel}
        onCancel={() => setConfirmDialog(null)}
        onConfirm={() => {
          const d = confirmDialog;
          setConfirmDialog(null);
          d?.onConfirm();
        }}
      />
      <AuthConfigDialog
        key={authDialogNonce}
        open={authDialog != null}
        title={`Authentication — ${authDialog?.name ?? ""}`}
        description={
          authDialog?.kind === "project"
            ? "Applied to every collection, folder and request in this project unless they override it."
            : authDialog?.kind === "collection"
              ? "Applied to every folder and request in this collection unless they override it."
              : "Applied to every request in this folder unless they override it."
        }
        isProject={authDialog?.kind === "project" && authDialog.environment == null}
        initialValue={authDialogInitial()}
        variables={authDialogVariables()}
        owner={authDialog ? { kind: authDialog.kind, id: authDialog.id } : null}
        environmentName={
          authDialog?.kind === "project"
            ? authDialog.environment
            : (authDialogProject()?.activeEnvironment ?? null)
        }
        environments={
          authDialog?.kind === "project"
            ? parseProjectEnvironments(authDialogProject()?.environments).map((env) => env.name)
            : []
        }
        editingEnvironment={authDialog?.kind === "project" ? authDialog.environment : null}
        onEnvironmentChange={(environment) => {
          setAuthDialogNonce((n) => n + 1);
          setAuthDialog((current) => current && { ...current, environment });
        }}
        loading={
          setProjectAuth.isPending ||
          setEnvironmentAuth.isPending ||
          setCollectionAuth.isPending ||
          setFolderAuth.isPending
        }
        onCancel={() => setAuthDialog(null)}
        onSave={saveAuthDialog}
      />
      <VirtualUsersDialog
        open={virtualUsersProject != null}
        projectId={virtualUsersProject?.id ?? null}
        projectName={virtualUsersProject?.name ?? ""}
        onClose={() => setVirtualUsersProject(null)}
      />
      <ProjectVariablesDialog
        project={variablesProject}
        initialEnvironment={variablesProject?.openEnvironment}
        onClose={() => setVariablesProject(null)}
      />
    </div>
  );
}
