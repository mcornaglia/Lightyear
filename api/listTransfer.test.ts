import { describe, expect, it, vi } from "vitest";
import { collections, folders, projects, requestInstances, requests } from "@db/schema";

vi.stubEnv("SQLITE_PATH", ":memory:");
const { getDb } = await import("./queries/connection");
const { listsRouter } = await import("./listsRouter");
const caller = listsRouter.createCaller({ req: new Request("http://localhost"), resHeaders: new Headers() });
const db = getDb();

describe("export / import execution list", () => {
  it("rebuilds the list, schema and APIs from the exported file without credentials", async () => {
    const [project] = await db.insert(projects).values({
      name: "Shop",
      variables: JSON.stringify([{ key: "host", value: "http://x", enabled: true }, { key: "$$token", value: "enc:v1:abc", enabled: true }]),
    }).returning();
    const [collection] = await db.insert(collections).values({ name: "Orders", projectId: project.id }).returning();
    const [folder] = await db.insert(folders).values({ name: "v1", collectionId: collection.id }).returning();
    const [a, b] = await db.insert(requests).values([
      { collectionId: collection.id, folderId: folder.id, name: "List", url: "{{host}}/orders", authType: "bearer", bearerToken: "secret",
        headers: JSON.stringify([{ key: "Authorization", value: "Bearer secret", enabled: true }, { key: "Accept", value: "json", enabled: true }]) },
      { collectionId: collection.id, name: "Create", method: "POST", url: "{{host}}/orders" },
    ]).returning();
    const [instance] = await db.insert(requestInstances).values({ requestId: b.id, name: "Big order", url: "{{host}}/orders?big=1" }).returning();
    const source = await caller.create({
      name: "Smoke", items: [{ requestId: a.id }, { requestId: b.id, instanceId: instance.id }],
      plan: { stages: [{ itemIds: [1, 0], mode: "sequential", repeat: 2, name: "Go" }], run: { users: 2, rounds: 1, testType: "concurrent", rampDelayMs: 0, virtualUserIds: [7] } },
    });

    const { bundle, skipped } = await caller.export({ id: source.id });
    expect(skipped).toBe(0);
    const text = JSON.stringify(bundle);
    expect(text).not.toContain("secret");
    expect(text).not.toContain("enc:v1");
    expect(bundle.apis[0].request.authType).toBe("inherit");

    // Same instance: everything already exists, only the list is new (renamed to avoid a clash).
    const again = await caller.import({ json: text });
    expect(again.name).toBe("Smoke (imported)");
    expect(again.created).toEqual({ projects: 0, collections: 0, requests: 0, instances: 0 });

    // Fresh instance: wipe the APIs the list pointed at, then import rebuilds them.
    await db.delete(requestInstances);
    await db.delete(requests);
    await db.delete(folders);
    await db.delete(collections);
    await db.delete(projects);
    const fresh = await caller.import({ json: text });
    expect(fresh.created).toEqual({ projects: 1, collections: 1, requests: 2, instances: 1 });

    const imported = (await caller.list()).find((l) => l.id === fresh.id)!;
    expect(imported.items.map((i) => i.name)).toEqual(["List", "Big order"]);
    expect(imported.plan!.stages[0]).toMatchObject({ name: "Go", repeat: 2 });
    expect(imported.plan!.stages[0].itemIds).toEqual([imported.items[1].itemId, imported.items[0].itemId]);
    expect(imported.plan!.run!.virtualUserIds).toEqual([]);
  });

  it("rejects files that are not an export", async () => {
    await expect(caller.import({ json: "{nope" })).rejects.toThrow("not valid JSON");
    await expect(caller.import({ json: JSON.stringify({ format: "other" }) })).rejects.toThrow("Not a Lightyear execution list export");
  });
});
