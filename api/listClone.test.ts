import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { collections, execListItems, projects, requests } from "@db/schema";

vi.stubEnv("SQLITE_PATH", ":memory:");
const { getDb } = await import("./queries/connection");
const { listsRouter } = await import("./listsRouter");
const caller = listsRouter.createCaller({ req: new Request("http://localhost"), resHeaders: new Headers() });
const db = getDb();

describe("clone execution list", () => {
  it("copies items in order and remaps the schema to the new item ids", async () => {
    const [project] = await db.insert(projects).values({ name: "Clone" }).returning();
    const [collection] = await db.insert(collections).values({ name: "Clone", projectId: project.id }).returning();
    const apis = await db.insert(requests).values(["a", "b", "c"].map((n) => ({
      collectionId: collection.id, name: `API ${n}`, url: `http://localhost/${n}`,
    }))).returning();
    const source = await caller.create({
      name: "Original", items: apis.map((api) => ({ requestId: api.id })),
      plan: { stages: [{ itemIds: [2, 0], mode: "sequential", repeat: 1, name: "First" }, { itemIds: [1], mode: "parallel", repeat: 2 }] },
    });

    const copy = await caller.clone({ id: source.id, name: "  Original (copy)  " });
    expect(copy.name).toBe("Original (copy)");

    const lists = await caller.list();
    const original = lists.find((l) => l.id === source.id)!;
    const cloned = lists.find((l) => l.id === copy.id)!;
    expect(cloned.items.map((i) => i.requestId)).toEqual(original.items.map((i) => i.requestId));
    const ownIds = new Set(cloned.items.map((i) => i.itemId));
    expect(cloned.items.some((i) => original.items.some((o) => o.itemId === i.itemId))).toBe(false);
    expect(cloned.plan!.stages.flatMap((s) => s.itemIds).every((id) => ownIds.has(id))).toBe(true);
    // Same shape as the source: item at schema position maps to the same request.
    const requestOf = (list: typeof cloned, id: number) => list.items.find((i) => i.itemId === id)!.requestId;
    expect(cloned.plan!.stages.map((s) => s.itemIds.map((id) => requestOf(cloned, id))))
      .toEqual(original.plan!.stages.map((s) => s.itemIds.map((id) => requestOf(original, id))));
    expect(cloned.plan!.stages[0].name).toBe("First");
    expect(await db.select().from(execListItems).where(eq(execListItems.listId, source.id))).toHaveLength(3);
  });

  it("rejects an unknown list", async () => {
    await expect(caller.clone({ id: 999999, name: "x" })).rejects.toThrow("not found");
  });
});
