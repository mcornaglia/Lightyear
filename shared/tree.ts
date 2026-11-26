// Lightyear workspace hierarchy (tree):
//   Project
//   ├─ Collection ── Topic ── Folder…     (Folders also directly under a Collection)
//   └─ Application view ── Folder…
// Folders nest to any depth under a Collection, Topic, Application view or Folder.
// Requests hang off any node by nodeId.

export type NodeType = "project" | "collection" | "view" | "topic" | "folder";

export type TreeNode = {
  id: string;
  parentId: string | null;
  type: NodeType;
  name: string;
  sortOrder?: number;
  createdAt?: string;
};

export interface PickItem {
  id: string | number;
  nodeId: string | null | undefined;
  label: string;
  icon?: string;
  hint?: string;
  children?: { id: string | number; label: string; icon?: string; hint?: string }[];
}

export const NODE_TYPES: Record<NodeType, { label: string; children: NodeType[] }> = {
  project: { label: "Project", children: ["collection", "view"] },
  collection: { label: "Collection", children: ["topic", "folder"] },
  view: { label: "Application view", children: ["folder"] },
  topic: { label: "Topic", children: ["folder"] },
  folder: { label: "Folder", children: ["folder"] },
};

export const canContain = (parentType: NodeType | null, childType: NodeType): boolean =>
  parentType == null
    ? childType === "project"
    : Boolean(NODE_TYPES[parentType]?.children.includes(childType));

// Ancestors first, the node itself last; [] for an unknown id.
export function pathOf(nodes: TreeNode[], id: string | null | undefined): TreeNode[] {
  if (!id) return [];
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const path: TreeNode[] = [];
  for (
    let node = byId.get(id);
    node && !path.includes(node);
    node = node.parentId ? byId.get(node.parentId) : undefined
  ) {
    path.unshift(node);
  }
  return path;
}

export function tagsOf(nodes: TreeNode[], id: string | null | undefined) {
  const path = pathOf(nodes, id);
  const name = (type: NodeType) => path.find((node) => node.type === type)?.name || "";
  return {
    project: name("project"),
    collection: name("collection") || name("view"),
    topic: name("topic"),
    folder: path
      .filter((node) => node.type === "folder")
      .map((node) => node.name)
      .join(" / "),
    path: path.map((node) => node.name).join(" › "),
  };
}

// Throws a user-facing message when `node` cannot sit under `parentId`.
export function checkPlacement(
  nodes: TreeNode[],
  node: Partial<TreeNode> & { type: NodeType },
  parentId: string | null,
): void {
  const parent = parentId == null ? null : nodes.find((item) => item.id === parentId);
  if (parentId != null && !parent) throw new Error("The parent no longer exists.");
  if (!canContain(parent?.type ?? null, node.type)) {
    const a = (label: string) => `${/^[aeiou]/i.test(label) ? "an" : "a"} ${label}`;
    const what = a(NODE_TYPES[node.type]?.label || node.type);
    throw new Error(
      `${what[0].toUpperCase()}${what.slice(1)} cannot go under ${parent ? a(NODE_TYPES[parent.type].label) : "the top level"}.`,
    );
  }
  if (node.id && parent && pathOf(nodes, parent.id).some((item) => item.id === node.id)) {
    throw new Error("A node cannot move inside itself.");
  }
}
