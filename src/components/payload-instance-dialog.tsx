import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Braces, Shuffle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
const OMIT = Symbol("omit");
const DESCRIPTIVE_KEYS = ["name", "title", "label", "displayName", "description"];

function pathKey(path: string[]) {
  return path.map((segment) => segment.replaceAll("~", "~0").replaceAll("/", "~1")).join("/");
}

function isObject(value: JsonValue): value is Record<string, JsonValue> {
  return value !== null && !Array.isArray(value) && typeof value === "object";
}

function isDescriptiveObject(value: JsonValue) {
  return isObject(value) && (Object.keys(value).length === 0 || DESCRIPTIVE_KEYS.some((key) => typeof value[key] === "string" && value[key].trim()));
}

function selectionPaths(value: JsonValue, path: string[], isRoot = false): string[] {
  if (isObject(value)) {
    return !isRoot && isDescriptiveObject(value)
      ? [pathKey(path)]
      : Object.entries(value).flatMap(([key, entry]) => selectionPaths(entry, [...path, key]));
  }
  if (Array.isArray(value)) {
    return value.length
      ? value.flatMap((entry, index) => selectionPaths(entry, [...path, String(index)]))
      : [pathKey(path)];
  }
  return [pathKey(path)];
}

function descriptiveLabel(value: JsonValue, fallback: string): string {
  if (!isObject(value)) return fallback;
  for (const key of DESCRIPTIVE_KEYS) {
    const candidate = value[key];
    if (typeof candidate === "string" && candidate.trim()) return candidate;
  }
  const firstText = Object.values(value).find((candidate) => typeof candidate === "string" && candidate.trim());
  return typeof firstText === "string" ? firstText : fallback;
}

function isIdentifierKey(key: string) {
  return key === "id" || key.endsWith("Id") || key.endsWith("_id");
}

function significantPayload(value: JsonValue, isRoot = false): JsonValue {
  if (Array.isArray(value)) return value.map((entry) => significantPayload(entry));
  if (isObject(value)) {
    if (!isRoot && isDescriptiveObject(value)) return descriptiveLabel(value, "selected");
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !isIdentifierKey(key))
        .map(([key, entry]) => [key, significantPayload(entry)]),
    );
  }
  return value;
}

function keepSelected(value: JsonValue, path: string[], selected: Set<string>, isRoot = false): JsonValue | typeof OMIT {
  const id = pathKey(path);
  if (isObject(value)) {
    if (!isRoot && isDescriptiveObject(value)) return selected.has(id) ? value : OMIT;
    const result: Record<string, JsonValue> = {};
    for (const [key, entry] of Object.entries(value)) {
      const kept = keepSelected(entry, [...path, key], selected);
      if (kept !== OMIT) result[key] = kept;
    }
    return Object.keys(result).length ? result : OMIT;
  }
  if (Array.isArray(value)) {
    if (!value.length) return selected.has(id) ? value : OMIT;
    const entries = value.map((entry, index) => keepSelected(entry, [...path, String(index)], selected)).filter((entry): entry is JsonValue => entry !== OMIT);
    return entries.length ? entries : OMIT;
  }
  return selected.has(id) ? value : OMIT;
}

function selectionCounters(value: JsonValue): string[] {
  if (!isObject(value)) return [];
  return Object.entries(value).map(([key, entry]) => {
    const count = Array.isArray(entry) ? entry.length : 1;
    return `${key ? `${key[0].toUpperCase()}${key.slice(1)}` : "Payload"}: ${count}`;
  });
}

const MAX_PERMUTATIONS = 200;
type PermuteTarget = { label: string; path: string[]; isArray: boolean; entries: { key: string; value: JsonValue }[] };

/** Arrays and objects with several entries; each one can be split into one instance per entry. */
function permuteTargets(value: JsonValue, path: string[], isRoot = false): PermuteTarget[] {
  if (Array.isArray(value)) {
    return value.length > 1 && value.length <= MAX_PERMUTATIONS
      ? [{ label: path.join("."), path, isArray: true, entries: value.map((entry, index) => ({ key: String(index), value: entry })) }]
      : [];
  }
  if (!isObject(value) || (!isRoot && isDescriptiveObject(value))) return [];
  const entries = Object.entries(value);
  const own: PermuteTarget[] = entries.length > 1 && entries.length <= MAX_PERMUTATIONS
    ? [{ label: path.length ? path.join(".") : "payload", path, isArray: false, entries: entries.map(([key, entry]) => ({ key, value: entry })) }]
    : [];
  return [...own, ...entries.flatMap(([key, entry]) => permuteTargets(entry, [...path, key]))];
}

function replaceAt(value: JsonValue, path: string[], replacement: JsonValue): JsonValue {
  if (!path.length) return replacement;
  const [head, ...rest] = path;
  if (isObject(value)) return { ...value, [head]: replaceAt(value[head], rest, replacement) };
  return value;
}

function JsonNode({ value, path, label, selected, onToggle, root = false }: { value: JsonValue; path: string[]; label: string; selected: Set<string>; onToggle: (paths: string[], checked: boolean) => void; root?: boolean }) {
  const [expanded, setExpanded] = useState(true);
  const leaves = useMemo(() => selectionPaths(value, path, root), [value, path, root]);
  const checked = leaves.every((id) => selected.has(id));
  const partial = !checked && leaves.some((id) => selected.has(id));
  const isGroup = Array.isArray(value) || (isObject(value) && !isDescriptiveObject(value));
  const children = Array.isArray(value) ? value.map((entry, index) => [String(index), entry] as const) : isGroup && isObject(value) ? Object.entries(value) : [];
  const summary = Array.isArray(value) ? `[${value.length}]` : isObject(value) ? `${Object.keys(value).length} fields` : JSON.stringify(value);

  if (root) return <div className="select-none">{children.map(([key, entry]) => <JsonNode key={key} value={entry} path={[...path, key]} label={descriptiveLabel(entry, key)} selected={selected} onToggle={onToggle} />)}</div>;

  return <div className="select-none">
    <div className="flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 hover:bg-zinc-800/70">
      {isGroup ? <button type="button" aria-label={`${expanded ? "Collapse" : "Expand"} ${label}`} onClick={() => setExpanded((open) => !open)} className="grid h-4 w-4 shrink-0 place-items-center text-zinc-500 hover:text-zinc-200">{expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}</button> : <span className="w-4 shrink-0" />}
      <Checkbox checked={partial ? "indeterminate" : checked} onCheckedChange={(next) => onToggle(leaves, next === true)} aria-label={`Include ${label}`} className="border-zinc-600 data-[state=checked]:border-violet-500 data-[state=checked]:bg-violet-600" />
      <span className="min-w-0 flex-1 truncate font-mono text-xs text-zinc-200">{label}</span>
      <span className="max-w-[42%] truncate font-mono text-[11px] text-zinc-500">{summary}</span>
    </div>
    {isGroup && expanded && children.length > 0 && <div className="ml-4 border-l border-zinc-800 pl-2">{children.map(([key, entry]) => <JsonNode key={key} value={entry} path={[...path, key]} label={descriptiveLabel(entry, Array.isArray(value) ? `[${key}]` : key)} selected={selected} onToggle={onToggle} />)}</div>}
  </div>;
}

type NewInstance = { name: string; body: string; selectionSummary: string };

export function PayloadInstanceDialog({ open, request, creating, onOpenChange, onCreate, onCreateMany }: { open: boolean; request: { id: number; name: string; body: string | null; bodyType: string }; creating: boolean; onOpenChange: (open: boolean) => void; onCreate: (body: string, name: string, selectionSummary: string) => void; onCreateMany: (instances: NewInstance[]) => void }) {
  const parsed = useMemo(() => {
    if (request.bodyType !== "json" || !request.body?.trim()) return null;
    try { return JSON.parse(request.body) as JsonValue; } catch { return null; }
  }, [request]);
  const allLeaves = useMemo(() => parsed === null ? [] : selectionPaths(parsed, [], true), [parsed]);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(allLeaves));
  useEffect(() => {
    if (open) setSelected(new Set(allLeaves));
  }, [open, request.id, allLeaves]);
  const selectedPayload = useMemo(() => parsed === null ? OMIT : keepSelected(parsed, [], selected, true), [parsed, selected]);
  const significantSelection = useMemo(() => selectedPayload === OMIT ? null : significantPayload(selectedPayload, true), [selectedPayload]);
  const selectionSummary = useMemo(() => significantSelection === null ? "" : JSON.stringify(significantSelection, null, 2), [significantSelection]);
  const selectionCount = selected.size;
  const counterTitle = useMemo(() => significantSelection === null ? [] : selectionCounters(significantSelection), [significantSelection]);
  const instanceName = `${request.name} instance${counterTitle.length ? ` — ${counterTitle.join(", ")}` : ""}`.slice(0, 255);
  const targets = useMemo(() => selectedPayload === OMIT ? [] : permuteTargets(selectedPayload, [], true), [selectedPayload]);
  const permute = (target: PermuteTarget) => {
    if (selectedPayload === OMIT) return;
    onCreateMany(target.entries.map(({ key, value }) => {
      const payload = replaceAt(selectedPayload, target.path, target.isArray ? [value] : { [key]: value });
      const entryLabel = target.isArray ? (isObject(value) ? descriptiveLabel(value, `[${key}]`) : Array.isArray(value) ? `[${key}]` : String(value)) : key;
      return {
        name: `${request.name} — ${target.label}: ${entryLabel}`.slice(0, 255),
        body: JSON.stringify(payload),
        selectionSummary: JSON.stringify(significantPayload(payload, true), null, 2),
      };
    }));
  };
  const toggle = (paths: string[], checked: boolean) => setSelected((current) => {
    const next = new Set(current); paths.forEach((item) => checked ? next.add(item) : next.delete(item)); return next;
  });
  const reset = (next: Set<string>) => setSelected(next);

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="flex h-[calc(100vh-2rem)] w-[calc(100vw-2rem)] max-w-none flex-col border-zinc-800 bg-zinc-950 text-zinc-100 sm:w-[calc(50vw-1rem)] sm:max-w-none">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><Braces className="h-5 w-5 text-violet-400" />Create a tailored instance</DialogTitle>
        <DialogDescription className="text-zinc-500">Select values or whole objects from the mother payload. Objects are copied intact into the instance.</DialogDescription>
      </DialogHeader>
      {!parsed ? <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-sm text-amber-200">This request does not have a valid JSON payload to customize. Use “Add blank instance” to clone it unchanged.</div> : <div className="grid min-h-0 flex-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
        <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/40">
          <div className="flex items-center justify-between gap-3 border-b border-zinc-800 px-3 py-2.5"><div><p className="text-sm font-medium text-zinc-100">Request payload</p><p className="text-xs text-zinc-500">{selectionCount} selected</p></div><div className="flex gap-1"><Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-zinc-400 hover:text-zinc-100" onClick={() => reset(new Set(allLeaves))}>All</Button><Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-zinc-400 hover:text-zinc-100" onClick={() => reset(new Set())}>None</Button></div></div>
          <div className="min-h-0 flex-1 overflow-auto p-2"><JsonNode value={parsed} path={[]} label="root" root selected={selected} onToggle={toggle} /></div>
        </section>
        <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/40"><div className="border-b border-zinc-800 px-3 py-2.5"><p className="text-sm font-medium text-zinc-100">Instance payload preview</p><p className="text-xs text-zinc-500">Only selected paths will be copied</p></div><pre className="min-h-0 flex-1 overflow-auto p-3 font-mono text-xs leading-5 text-violet-200">{selectedPayload === OMIT ? "Select one or more values to build this instance." : JSON.stringify(selectedPayload, null, 2)}</pre></section>
      </div>}
      <div className="flex items-center justify-end gap-2">
        <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>Cancel</Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" disabled={targets.length === 0 || creating} title={targets.length === 0 ? "Select an object or array with at least two entries" : undefined}><Shuffle className="mr-1.5 h-3.5 w-3.5" />Permute by…</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-80 border-zinc-800 bg-zinc-900 text-zinc-100">
            {targets.map((target) => <DropdownMenuItem key={target.label} className="cursor-pointer" onSelect={() => permute(target)}>Permute by {target.label}<span className="ml-3 text-xs text-zinc-500">{target.entries.length} instances</span></DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button size="sm" className="bg-violet-600 text-white hover:bg-violet-500" disabled={!parsed || selectedPayload === OMIT || creating} onClick={() => selectedPayload !== OMIT && onCreate(JSON.stringify(selectedPayload), instanceName, selectionSummary)}>{creating ? "Creating…" : "Create instance"}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
