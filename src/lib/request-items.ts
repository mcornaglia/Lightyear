import { methodClassName } from "@/lib/format";
import type { PickItem } from "../../shared/tree";

type Request = { id: number; name: string; method: string; nodeId?: string | null };
type Instance = { id: number; requestId: number; name: string };

const esc = (value: string) => value.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

export const methodIcon = (method: string) => `<b class="font-mono text-[10px] ${methodClassName(method)}">${esc(method)}</b>`;

/** Requests as picker items (ids `request:<id>`), with their instances (`instance:<id>`) under them. */
export function requestItems(requests: Request[], instances: Instance[] = []): PickItem[] {
  return requests.map((request) => ({
    id: `request:${request.id}`,
    nodeId: request.nodeId,
    label: request.name,
    icon: methodIcon(request.method),
    children: instances.filter((i) => i.requestId === request.id).map((i) => ({ id: `instance:${i.id}`, label: i.name, hint: "Instance" })),
  }));
}

/**
 * Identifies the saved revision the request editor shows. Every refetch (a Send refreshes the lists) returns new
 * Date objects for an unchanged row, so key on times: an object dependency would reload the editor from the saved
 * row on each refetch and drop unsaved edits.
 */
export function editorRevision(
  requestId: number | null,
  instanceId: number | null,
  request?: { updatedAt: Date } | null,
  instance?: { updatedAt: Date } | null,
) {
  return `${requestId}:${instanceId}:${request?.updatedAt.getTime()}:${instance?.updatedAt.getTime()}`;
}
