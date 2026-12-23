// Repro: 1 user, 10 APIs in one parallel stage must all fire at t≈0.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createServer } from "node:http";
import { eq } from "drizzle-orm";
import { collections, execLists, execListItems, projects, requests, runResults, runs } from "@db/schema";

vi.stubEnv("SQLITE_PATH", ":memory:");
const { getDb } = await import("./queries/connection");
const { listsRouter } = await import("./listsRouter");
const caller = listsRouter.createCaller({ req: new Request("http://localhost"), resHeaders: new Headers() });
const db = getDb();

let server: ReturnType<typeof createServer>;
let listId: number;

beforeAll(async () => {
  // Each call answers after 200ms: serial execution would take ~2s, parallel ~0.2s.
  server = createServer((_req, res) => setTimeout(() => { res.statusCode = 200; res.end("ok"); }, 200));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test server port");
  const [project] = await db.insert(projects).values({ name: "Burst" }).returning();
  const [collection] = await db.insert(collections).values({ name: "Burst", projectId: project.id }).returning();
  const apis = await db.insert(requests).values(
    Array.from({ length: 10 }, (_, i) => ({
      collectionId: collection.id, name: `API ${i}`, url: `http://127.0.0.1:${address.port}/${i}`, authType: "none" as const,
    })),
  ).returning();
  const [list] = await db.insert(execLists).values({ name: "Burst" }).returning();
  listId = list.id;
  await db.insert(execListItems).values(apis.map((api, position) => ({ listId, requestId: api.id, position })));
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  vi.unstubAllEnvs();
});

describe("parallel burst", () => {
  it("fires all 10 APIs of a parallel stage at once for one user", async () => {
    const items = await db.select().from(execListItems).where(eq(execListItems.listId, listId));
    // Exactly what the schema editor saves for one parallel stage holding every API.
    await caller.updatePlan({ id: listId, plan: { stages: [{ itemIds: items.map((i) => i.id), mode: "parallel", repeat: 1 }] } });
    const { runId } = await caller.run({ id: listId, users: 1, rounds: 1, testType: "concurrent" });
    await vi.waitFor(async () => {
      const [run] = await db.select().from(runs).where(eq(runs.id, runId));
      expect(run.finishedAt).not.toBeNull();
    }, { timeout: 15000 });
    const results = await db.select().from(runResults).where(eq(runResults.runId, runId));
    expect(results).toHaveLength(10);
    const starts = results.map((r) => r.startedAt!.getTime());
    const finishes = results.map((r) => r.finishedAt!.getTime());
    // Every call starts before the first one finishes: nothing waited for another.
    expect(Math.max(...starts)).toBeLessThanOrEqual(Math.min(...finishes));
    // And they start within a small window of each other (t≈0).
    expect(Math.max(...starts) - Math.min(...starts)).toBeLessThan(100);
  });

  it("runs a stageless list serially, in order", async () => {
    await caller.updatePlan({ id: listId, plan: null });
    const { runId } = await caller.run({ id: listId, users: 1, rounds: 1, testType: "concurrent" });
    await vi.waitFor(async () => {
      const [run] = await db.select().from(runs).where(eq(runs.id, runId));
      expect(run.finishedAt).not.toBeNull();
    }, { timeout: 15000 });
    const results = await db.select().from(runResults).where(eq(runResults.runId, runId));
    expect(results).toHaveLength(10);
    for (let i = 1; i < results.length; i++) {
      expect(results[i].startedAt!.getTime()).toBeGreaterThanOrEqual(results[i - 1].finishedAt!.getTime());
    }
  });

  async function runToListen(users: number) {
    const { runId } = await caller.run({ id: listId, users, rounds: 1, testType: "concurrent" });
    const start = Date.now();
    for (;;) {
      const [run] = await db.select().from(runs).where(eq(runs.id, runId));
      if (run.finishedAt) return { runId, wallMs: Date.now() - start };
      if (Date.now() - start > 15000) throw new Error("run did not finish in time");
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  it("fires 10 APIs at once for each of 2 users, users running independently", async () => {
    const items = await db.select().from(execListItems).where(eq(execListItems.listId, listId));
    await caller.updatePlan({ id: listId, plan: { stages: [{ itemIds: items.map((i) => i.id), mode: "parallel", repeat: 1 }] } });
    const { runId, wallMs } = await runToListen(2);
    const results = await db.select().from(runResults).where(eq(runResults.runId, runId));
    expect(results).toHaveLength(20);
    for (const userIndex of [1, 2]) {
      const own = results.filter((r) => r.userIndex === userIndex);
      expect(own).toHaveLength(10);
      const starts = own.map((r) => r.startedAt!.getTime());
      const finishes = own.map((r) => r.finishedAt!.getTime());
      // All of this user's calls start before any of its calls finish: nothing waited on anything else.
      expect(Math.max(...starts)).toBeLessThanOrEqual(Math.min(...finishes));
      expect(Math.max(...starts) - Math.min(...starts)).toBeLessThan(100);
    }
    // One call latency total (~200ms + overhead), not 2x serial (~400ms) or serial (~2s).
    expect(wallMs).toBeLessThan(1000);
  });

  it("runs repeat 2 as two sequential bursts, each burst fully simultaneous", async () => {
    const items = await db.select().from(execListItems).where(eq(execListItems.listId, listId));
    await caller.updatePlan({ id: listId, plan: { stages: [{ itemIds: items.map((i) => i.id), mode: "parallel", repeat: 2 }] } });
    const { runId } = await runToListen(1);
    const results = await db.select().from(runResults).where(eq(runResults.runId, runId));
    expect(results).toHaveLength(20);
    const sorted = [...results].sort((a, b) => a.startedAt!.getTime() - b.startedAt!.getTime());
    const first = sorted.slice(0, 10);
    const second = sorted.slice(10);
    // Within each repeat all 10 fire together...
    for (const burst of [first, second]) {
      const starts = burst.map((r) => r.startedAt!.getTime());
      expect(Math.max(...starts) - Math.min(...starts)).toBeLessThan(100);
    }
    // ...but the second burst only starts after the first repeat fully finished.
    expect(Math.max(...first.map((r) => r.finishedAt!.getTime()))).toBeLessThanOrEqual(Math.min(...second.map((r) => r.startedAt!.getTime())));
  });

  it("finishes a sequential stage before bursting a later parallel stage", async () => {
    const items = await db.select().from(execListItems).where(eq(execListItems.listId, listId));
    const ids = items.map((i) => i.id);
    await caller.updatePlan({ id: listId, plan: { stages: [
      { itemIds: ids.slice(0, 3), mode: "sequential", repeat: 1 },
      { itemIds: ids, mode: "parallel", repeat: 1 },
    ] } });
    const { runId } = await runToListen(1);
    const results = await db.select().from(runResults).where(eq(runResults.runId, runId));
    expect(results).toHaveLength(13);
    const sorted = [...results].sort((a, b) => a.startedAt!.getTime() - b.startedAt!.getTime());
    // The 3 sequential calls are strictly in order, each waiting for the previous.
    for (const r of sorted.slice(0, 3)) {
      expect(r.requestName.startsWith("API ")).toBe(true);
    }
    expect(sorted[0].finishedAt!.getTime()).toBeLessThanOrEqual(sorted[1].startedAt!.getTime());
    expect(sorted[1].finishedAt!.getTime()).toBeLessThanOrEqual(sorted[2].startedAt!.getTime());
    // The sequential stage is done before the parallel burst starts.
    expect(sorted[2].finishedAt!.getTime()).toBeLessThanOrEqual(sorted[3].startedAt!.getTime());
    // The burst is simultaneous.
    const burst = sorted.slice(3);
    expect(burst).toHaveLength(10);
    const starts = burst.map((r) => r.startedAt!.getTime());
    expect(Math.max(...starts) - Math.min(...starts)).toBeLessThan(100);
  });
});