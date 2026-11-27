// Dual-mode hierarchy binding for Lightyear:
// - Standalone (default, PROJECT_Z_URL unset): owns its tree locally in data/tree.json.
// - Hosted in Project Z (PROJECT_Z_URL set): syncs with Project Z's shared /api/platform/tree.
//
// In both modes:
//   project → projects row · collection, view → collections row · topic, folder → folders row.
// Requests point at their node and keep collectionId/folderId of the nearest bound rows,
// so the runner, auth inheritance, and project variables work identically.
import { eq, inArray } from "drizzle-orm";
import { collections, folders, projects, requests, virtualUsers } from "@db/schema";
import { getDb } from "./queries/connection";
import { pathOf, type TreeNode } from "../shared/tree";
import { adoptNodes, deleteNode as deleteTreeNode, readTree, type AdoptEntry } from "./treeStore";

export const isProjectZHosted = () => Boolean(process.env.PROJECT_Z_URL?.trim());
const gatewayUrl = () => (process.env.PROJECT_Z_URL || "").trim().replace(/\/$/, "");

let remoteCache: { at: number; nodes: TreeNode[] } = { at: 0, nodes: [] };

async function gatewayJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${gatewayUrl()}${path}`, {
    ...init,
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error(`The Project Z hierarchy returned ${response.status}.`);
  return response.json() as Promise<T>;
}

export async function treeNodes(maxAgeMs = 2_000): Promise<TreeNode[]> {
  if (!isProjectZHosted()) return readTree().nodes;
  if (Date.now() - remoteCache.at > maxAgeMs) {
    try {
      const data = await gatewayJson<{ nodes: TreeNode[] }>("/api/platform/tree");
      remoteCache = { at: Date.now(), nodes: data.nodes };
    } catch {
      remoteCache.at = Date.now();
    }
  }
  return remoteCache.nodes;
}

const isCollectionType = (type: TreeNode["type"]) => type === "collection" || type === "view";
const isFolderType = (type: TreeNode["type"]) => type === "topic" || type === "folder";

/**
 * Two-way sync between the active tree source (local tree.json or Project Z gateway)
 * and Lightyear's SQLite settings rows.
 */
export async function syncTree(): Promise<TreeNode[]> {
  const db = getDb();
  const hosted = isProjectZHosted();
  let nodes = hosted ? await treeNodes(0) : readTree().nodes;
  if (hosted && !nodes.length) return nodes;

  const [projectRows, collectionRows, folderRows] = await Promise.all([
    db.select().from(projects),
    db.select().from(collections),
    db.select().from(folders),
  ]);

  const unbound = [...projectRows, ...collectionRows, ...folderRows].some((row) => !row.nodeId);
  if (unbound) {
    const projectNode = new Map(projectRows.map((row) => [row.id, row.nodeId]));
    const collectionNode = new Map(collectionRows.map((row) => [row.id, row.nodeId]));
    const entries: (AdoptEntry & { appId?: string })[] = [
      ...projectRows
        .filter((row) => !row.nodeId)
        .map((row) => ({
          key: `p:${row.id}`,
          parentKey: null,
          type: "project" as const,
          name: row.name,
          appId: String(row.id),
        })),
      ...collectionRows
        .filter((row) => !row.nodeId)
        .map((row) => {
          const parentNodeId = row.projectId == null ? null : projectNode.get(row.projectId);
          return {
            key: `c:${row.id}`,
            parentKey: row.projectId == null ? "unassigned" : parentNodeId ? null : `p:${row.projectId}`,
            parentNodeId,
            type: "collection" as const,
            name: row.name,
            appId: `c${row.id}`,
          };
        }),
      ...folderRows
        .filter((row) => !row.nodeId)
        .map((row) => {
          const parentNodeId = collectionNode.get(row.collectionId);
          return {
            key: `f:${row.id}`,
            parentKey: parentNodeId ? null : `c:${row.collectionId}`,
            parentNodeId,
            type: "folder" as const,
            name: row.name,
            appId: `f${row.id}`,
          };
        }),
    ];

    try {
      const map = hosted
        ? (
            await gatewayJson<{ map: Record<string, string> }>("/api/platform/tree/adopt", {
              method: "POST",
              body: JSON.stringify({ app: "lightyear", entries }),
            })
          ).map
        : adoptNodes(entries);

      for (const row of projectRows) {
        if (!row.nodeId && map[`p:${row.id}`]) {
          await db.update(projects).set({ nodeId: (row.nodeId = map[`p:${row.id}`]) }).where(eq(projects.id, row.id));
        }
      }
      for (const row of collectionRows) {
        if (!row.nodeId && map[`c:${row.id}`]) {
          await db.update(collections).set({ nodeId: (row.nodeId = map[`c:${row.id}`]) }).where(eq(collections.id, row.id));
        }
      }
      for (const row of folderRows) {
        if (!row.nodeId && map[`f:${row.id}`]) {
          await db.update(folders).set({ nodeId: (row.nodeId = map[`f:${row.id}`]) }).where(eq(folders.id, row.id));
        }
      }
      nodes = hosted ? await treeNodes(0) : readTree().nodes;
    } catch {
      /* gateway busy: next sync retries */
    }
  } else if (!hosted) {
    nodes = readTree().nodes;
  }

  const projectByNode = new Map(projectRows.filter((r) => r.nodeId).map((r) => [r.nodeId!, r]));
  const collectionByNode = new Map(collectionRows.filter((r) => r.nodeId).map((r) => [r.nodeId!, r]));
  const folderByNode = new Map(folderRows.filter((r) => r.nodeId).map((r) => [r.nodeId!, r]));
  const byId = new Map(nodes.map((node) => [node.id, node]));

  const ordered: TreeNode[] = [];
  const visit = (parentId: string | null) =>
    nodes
      .filter((n) => n.parentId === parentId)
      .forEach((n) => {
        ordered.push(n);
        visit(n.id);
      });
  visit(null);

  for (const node of ordered) {
    const path = pathOf(nodes, node.id);
    if (node.type === "project") {
      const row = projectByNode.get(node.id);
      if (!row) {
        const [created] = await db.insert(projects).values({ name: node.name, nodeId: node.id }).returning();
        projectByNode.set(node.id, created);
      } else if (row.name !== node.name) {
        await db.update(projects).set({ name: node.name }).where(eq(projects.id, row.id));
      }
    } else if (isCollectionType(node.type)) {
      const projectId = projectByNode.get(path[0]?.id)?.id ?? null;
      const row = collectionByNode.get(node.id);
      if (!row) {
        const [created] = await db.insert(collections).values({ name: node.name, projectId, nodeId: node.id }).returning();
        collectionByNode.set(node.id, created);
      } else if (row.name !== node.name || row.projectId !== projectId) {
        await db.update(collections).set({ name: node.name, projectId }).where(eq(collections.id, row.id));
      }
    } else {
      const owner = [...path].reverse().find((n) => isCollectionType(n.type));
      const collectionId = owner ? collectionByNode.get(owner.id)?.id : undefined;
      if (collectionId == null) continue;
      const row = folderByNode.get(node.id);
      if (!row) {
        const [created] = await db.insert(folders).values({ name: node.name, collectionId, nodeId: node.id }).returning();
        folderByNode.set(node.id, created);
      } else if (row.name !== node.name || row.collectionId !== collectionId) {
        await db.update(folders).set({ name: node.name, collectionId }).where(eq(folders.id, row.id));
      }
    }
  }

  const folderById = new Map([...folderByNode.values()].map((r) => [r.id, r]));
  const collectionById = new Map([...collectionByNode.values()].map((r) => [r.id, r]));
  for (const request of await db.select().from(requests)) {
    if (!request.nodeId) {
      const nodeId =
        (request.folderId != null ? folderById.get(request.folderId)?.nodeId : null) ??
        collectionById.get(request.collectionId)?.nodeId ??
        null;
      if (nodeId) await db.update(requests).set({ nodeId }).where(eq(requests.id, request.id));
      continue;
    }
    if (!byId.has(request.nodeId)) continue;
    const at = locate(nodes, collectionByNode, folderByNode, request.nodeId);
    if (at && (at.collectionId !== request.collectionId || at.folderId !== request.folderId)) {
      await db.update(requests).set(at).where(eq(requests.id, request.id));
    }
  }
  return nodes;
}

export type ImportedFolder = { key: string; parentKey: string | null; type: "topic" | "folder"; name: string; rowId: number };

/**
 * Binds the folder rows of a freshly imported collection to nested tree nodes and returns each node id by key.
 * Returns an empty map when the tree is unavailable; the next sync then files the folders flat under the collection.
 */
export async function adoptImportedFolders(collectionId: number, imported: ImportedFolder[]): Promise<Map<string, string>> {
  const nodeIds = new Map<string, string>();
  if (!imported.length) return nodeIds;
  try {
    await syncTree();
    const db = getDb();
    const collection = await db.query.collections.findFirst({ where: eq(collections.id, collectionId) });
    if (!collection?.nodeId) return nodeIds;
    const entries = imported.map((folder) => ({
      key: folder.key,
      parentKey: folder.parentKey,
      parentNodeId: folder.parentKey ? undefined : collection.nodeId,
      type: folder.type,
      name: folder.name,
      appId: `f${folder.rowId}`,
    }));
    const map = isProjectZHosted()
      ? (
          await gatewayJson<{ map: Record<string, string> }>("/api/platform/tree/adopt", {
            method: "POST",
            body: JSON.stringify({ app: "lightyear", entries }),
          })
        ).map
      : adoptNodes(entries);
    for (const folder of imported) {
      const nodeId = map[folder.key];
      if (!nodeId) continue;
      await db.update(folders).set({ nodeId }).where(eq(folders.id, folder.rowId));
      nodeIds.set(folder.key, nodeId);
    }
  } catch {
    /* gateway busy: the next sync adopts the folders flat */
  }
  return nodeIds;
}

/** Deletes a node and its descendants from the local tree; requests inside become Unfiled. */
export async function removeTreeNode(id: string): Promise<string[]> {
  const doomed = deleteTreeNode(id);
  const db = getDb();
  if (doomed.length > 0) {
    await db.update(requests).set({ nodeId: null }).where(inArray(requests.nodeId, doomed));
    const doomedProjects = await db.select({ id: projects.id }).from(projects).where(inArray(projects.nodeId, doomed));
    if (doomedProjects.length > 0) {
      const projectIds = doomedProjects.map((p) => p.id);
      await db.delete(virtualUsers).where(inArray(virtualUsers.projectId, projectIds));
    }
  }
  return doomed;
}

type Bound = { id: number };
/** The collection and deepest folder rows a node maps to; null for a project node. */
export function locate(
  nodes: TreeNode[],
  collectionByNode: Map<string, Bound>,
  folderByNode: Map<string, Bound>,
  nodeId: string,
) {
  const path = pathOf(nodes, nodeId).reverse();
  const collection = path.find((n) => isCollectionType(n.type));
  const folder = path.find((n) => isFolderType(n.type));
  const collectionId = collection ? collectionByNode.get(collection.id)?.id : undefined;
  if (collectionId == null) return null;
  return { collectionId, folderId: folder ? folderByNode.get(folder.id)?.id ?? null : null };
}

/** Folder/topic node ids above `nodeId` (nearest first), for auth inheritance through nested folders. */
export async function folderAncestors(nodeId: string | null | undefined): Promise<string[]> {
  if (!nodeId) return [];
  return pathOf(await treeNodes(), nodeId)
    .reverse()
    .slice(1)
    .filter((n) => isFolderType(n.type))
    .map((n) => n.id);
}
