// Local Lightyear hierarchy store (persisted next to data/app.db in tree.json).
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { NODE_TYPES, checkPlacement, type NodeType, type TreeNode } from "../shared/tree";
import { dbPath } from "./queries/dbPath";

type TreeFile = {
  version: number;
  nodes: TreeNode[];
};

let memoryTree: TreeFile | null = null;

function treeFilePath(): string | null {
  if (dbPath === ":memory:") return null;
  const dir = process.env.LIGHTYEAR_DATA_DIR || path.dirname(dbPath);
  return path.join(dir, "tree.json");
}

function loadTree(): TreeFile {
  const file = treeFilePath();
  if (!file) {
    memoryTree ??= { version: 1, nodes: [] };
    return memoryTree;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<TreeFile>;
    return {
      version: parsed.version ?? 1,
      nodes: Array.isArray(parsed.nodes) ? parsed.nodes : [],
    };
  } catch {
    return { version: 1, nodes: [] };
  }
}

function saveTree(tree: TreeFile): void {
  const file = treeFilePath();
  if (!file) {
    memoryTree = tree;
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(tree, null, 2));
  fs.renameSync(tmp, file);
}

const now = () => new Date().toISOString();
const clean = (value: unknown) => String(value ?? "").trim().slice(0, 120);

export function readTree(): TreeFile {
  return loadTree();
}

export function createNode({
  parentId = null,
  type,
  name,
}: {
  parentId?: string | null;
  type: NodeType;
  name: string;
}): TreeNode {
  const tree = loadTree();
  if (!NODE_TYPES[type]) throw new Error("Unknown node type.");
  const cleaned = clean(name);
  if (!cleaned) throw new Error("Give it a name.");
  const node: TreeNode = {
    id: randomUUID().replaceAll("-", ""),
    parentId: parentId || null,
    type,
    name: cleaned,
    sortOrder: 0,
    createdAt: now(),
  };
  checkPlacement(tree.nodes, node, node.parentId);
  node.sortOrder =
    1 +
    Math.max(
      -1,
      ...tree.nodes
        .filter((n) => n.parentId === node.parentId)
        .map((n) => n.sortOrder || 0),
    );
  tree.nodes.push(node);
  saveTree(tree);
  return node;
}

export function updateNode(
  id: string,
  changes: { name?: string; parentId?: string | null; sortOrder?: number },
): TreeNode {
  const tree = loadTree();
  const node = tree.nodes.find((n) => n.id === id);
  if (!node) throw Object.assign(new Error("Node not found."), { status: 404 });
  if ("parentId" in changes) checkPlacement(tree.nodes, node, changes.parentId || null);
  if ("name" in changes) {
    const cleaned = clean(changes.name);
    if (!cleaned) throw new Error("Give it a name.");
    node.name = cleaned;
  }
  if ("parentId" in changes) node.parentId = changes.parentId || null;
  if (typeof changes.sortOrder === "number" && Number.isFinite(changes.sortOrder)) {
    node.sortOrder = changes.sortOrder;
  }
  saveTree(tree);
  return node;
}

export function deleteNode(id: string): string[] {
  const tree = loadTree();
  if (!tree.nodes.some((n) => n.id === id)) {
    throw Object.assign(new Error("Node not found."), { status: 404 });
  }
  const doomed = new Set<string>([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const n of tree.nodes) {
      if (!doomed.has(n.id) && n.parentId && doomed.has(n.parentId)) {
        doomed.add(n.id);
        grew = true;
      }
    }
  }
  tree.nodes = tree.nodes.filter((n) => !doomed.has(n.id));
  saveTree(tree);
  return [...doomed];
}

export type AdoptEntry = {
  key: string;
  parentKey: string | null;
  parentNodeId?: string | null;
  type: NodeType;
  name: string;
};

// Idempotently binds locally created SQLite rows (imports, direct creates) to tree nodes.
export function adoptNodes(entries: AdoptEntry[]): Record<string, string> {
  const tree = loadTree();
  const map: Record<string, string> = {};
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

  const ensureUnassigned = () => {
    let holder = tree.nodes.find((n) => n.id === "unassigned-project");
    if (!holder) {
      holder = {
        id: "unassigned-project",
        parentId: null,
        type: "project",
        name: "Unassigned",
        sortOrder: 0,
        createdAt: now(),
      };
      tree.nodes.push(holder);
    }
    return holder.id;
  };

  for (const entry of entries) {
    const name = clean(entry.name) || "Untitled";
    let parentId: string | null = null;
    if (entry.parentNodeId) {
      parentId = entry.parentNodeId;
    } else if (entry.parentKey === "unassigned") {
      parentId = ensureUnassigned();
    } else if (entry.parentKey != null) {
      parentId = map[entry.parentKey] ?? null;
    }
    if (
      (entry.parentNodeId || entry.parentKey != null) &&
      (!parentId || !tree.nodes.some((n) => n.id === parentId))
    ) {
      continue;
    }
    let node = tree.nodes.find(
      (n) => n.type === entry.type && n.parentId === parentId && same(n.name, name),
    );
    if (!node) {
      node = {
        id: randomUUID().replaceAll("-", ""),
        parentId,
        type: entry.type,
        name,
        sortOrder:
          1 +
          Math.max(
            -1,
            ...tree.nodes
              .filter((n) => n.parentId === parentId)
              .map((n) => n.sortOrder || 0),
          ),
        createdAt: now(),
      };
      try {
        checkPlacement(tree.nodes, node, parentId);
      } catch {
        continue;
      }
      tree.nodes.push(node);
    }
    map[entry.key] = node.id;
  }
  saveTree(tree);
  return map;
}
