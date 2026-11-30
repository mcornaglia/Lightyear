import { it, vi, expect } from "vitest";
vi.stubEnv("SQLITE_PATH", ":memory:");
const { getDb } = await import("./queries/connection");
const { createNode } = await import("./treeStore");
const { syncTree, removeTreeNode } = await import("./tree");
const { requests, folders } = await import("@db/schema");

it("deletes a folder node", async () => {
  const db = getDb();
  const p = createNode({ type: "project", name: "P" });
  const c = createNode({ parentId: p.id, type: "collection", name: "C" });
  const f = createNode({ parentId: c.id, type: "folder", name: "F" });
  const g = createNode({ parentId: f.id, type: "folder", name: "G" });
  await syncTree();
  const frows = await db.select().from(folders);
  const col = (await db.query.collections.findFirst())!;
  await db.insert(requests).values({ collectionId: col.id, folderId: frows.find((r) => r.nodeId === g.id)!.id, nodeId: g.id, name: "r", url: "http://x" });
  await syncTree();
  const doomed = await removeTreeNode(f.id);
  await syncTree();
  expect(doomed.length).toBe(2);
});
