import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createServer } from "node:http";
import { eq } from "drizzle-orm";
import { collections, execLists, execListItems, projects, requests, runs, runResults, virtualUsers } from "@db/schema";
import { buildExecutionReport } from "@/lib/execution-report";

vi.stubEnv("SQLITE_PATH", ":memory:");
const { getDb } = await import("./queries/connection");
const { listsRouter } = await import("./listsRouter");
const caller = listsRouter.createCaller({ req: new Request("http://localhost"), resHeaders: new Headers() });
const db = getDb();
const received: { token: string | undefined; api: string | undefined }[] = [];
const server = createServer((req, res) => {
  received.push({ token: req.headers.authorization, api: req.url });
  setTimeout(() => { res.statusCode = req.url === "/b" ? 503 : 200; res.end("test"); }, 10);
});
let listId: number;
let profileIds: number[];

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test server port");
  const [project] = await db.insert(projects).values({ name: "Suite proof" }).returning();
  const [collection] = await db.insert(collections).values({ name: "Suite proof", projectId: project.id }).returning();
  const apis = await db.insert(requests).values(["a", "b"].map((api) => ({
    collectionId: collection.id, name: `API ${api}`, url: `http://127.0.0.1:${address.port}/${api}`, authType: "none" as const,
  }))).returning();
  const [list] = await db.insert(execLists).values({ name: "Suite proof" }).returning();
  listId = list.id;
  await db.insert(execListItems).values(apis.map((api, position) => ({ listId, requestId: api.id, position })));
  const profiles = await db.insert(virtualUsers).values(["Alice", "Bob"].map((name) => ({
    projectId: project.id, name, authType: "bearer" as const, bearerToken: name,
  }))).returning();
  profileIds = profiles.map((profile) => profile.id).reverse();
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  vi.unstubAllEnvs();
});

describe("persisted suite reports", () => {
  it.each(["sequential", "concurrent", "ramp"] as const)("records every user/API/execution in %s mode", async (testType) => {
    received.length = 0;
    const { runId, planned } = await caller.run({ id: listId, users: 200, rounds: 2,
      virtualUserIds: profileIds, testType, rampDelayMs: 25 });
    await vi.waitFor(async () => {
      const [run] = await db.select().from(runs).where(eq(runs.id, runId));
      expect(run.finishedAt).not.toBeNull();
    });
    const [run] = await db.select().from(runs).where(eq(runs.id, runId));
    const results = await db.select().from(runResults).where(eq(runResults.runId, runId));
    expect(planned).toBe(8);
    expect(run).toMatchObject({ testType, userCount: 2, rounds: 2, total: 8, okCount: 4, failCount: 4 });
    expect(results).toHaveLength(8);
    for (const userIndex of [1, 2]) {
      const userResults = results.filter((result) => result.userIndex === userIndex);
      expect(userResults.map((result) => result.executionNumber)).toEqual([1, 1, 2, 2]);
      expect(userResults.every((result) => result.userName === (userIndex === 1 ? "Bob" : "Alice"))).toBe(true);
      expect(userResults.every((result) => result.latencyMs >= 0)).toBe(true);
      expect(userResults.every((result) => result.startedAt != null && result.finishedAt != null && result.finishedAt >= result.startedAt)).toBe(true);
      for (let index = 1; index < userResults.length; index++) {
        expect(userResults[index].startedAt!.getTime()).toBeGreaterThanOrEqual(userResults[index - 1].finishedAt!.getTime());
      }
    }
    for (const token of ["Bearer Bob", "Bearer Alice"]) {
      expect(received.filter((call) => call.token === token).map((call) => call.api)).toEqual(["/a", "/b", "/a", "/b"]);
    }
    const report = buildExecutionReport(results, run.rounds);
    expect(report.rows).toHaveLength(4);
    expect(report.rows.every((row) => row.executions.size === 2)).toBe(true);
  });

  it("rejects unsupported modes, too many users, and invalid ramp delays", async () => {
    await expect(caller.run({ id: listId, users: 201 })).rejects.toThrow();
    await expect(caller.run({ id: listId, rampDelayMs: -1 })).rejects.toThrow();
    await expect(caller.run({ id: listId, rampDelayMs: 60001 })).rejects.toThrow();
    // @ts-expect-error Invalid runtime inputs must also be rejected.
    await expect(caller.run({ id: listId, testType: "chaos" })).rejects.toThrow();
  });

  it("executes and attributes all 200 concurrent users", async () => {
    const { runId, planned } = await caller.run({ id: listId, users: 200, rounds: 1, testType: "concurrent" });
    await vi.waitFor(async () => {
      const [run] = await db.select().from(runs).where(eq(runs.id, runId));
      expect(run.finishedAt).not.toBeNull();
    }, { timeout: 10000 });
    const results = await db.select().from(runResults).where(eq(runResults.runId, runId));
    expect(planned).toBe(400);
    expect(results).toHaveLength(400);
    expect(new Set(results.map((result) => result.userIndex)).size).toBe(200);
    expect(buildExecutionReport(results, 1).rows).toHaveLength(400);
  });
});

describe("execution schema", () => {
  it("runs a parallel pair, then one API repeated, per user", async () => {
    const items = await db.select().from(execListItems).where(eq(execListItems.listId, listId));
    const [a, b] = items.map((item) => item.id);
    await caller.updatePlan({ id: listId, plan: { stages: [
      { itemIds: [a, b], mode: "parallel", repeat: 1 },
      { itemIds: [b], mode: "sequential", repeat: 3 },
    ] } });
    await expect(caller.updatePlan({ id: listId, plan: { stages: [{ itemIds: [999999], mode: "sequential", repeat: 1 }] } }))
      .rejects.toThrow(/outside the list/);
    try {
      const { runId, planned } = await caller.run({ id: listId, users: 2, rounds: 1, testType: "concurrent" });
      await vi.waitFor(async () => {
        const [run] = await db.select().from(runs).where(eq(runs.id, runId));
        expect(run.finishedAt).not.toBeNull();
      });
      const results = await db.select().from(runResults).where(eq(runResults.runId, runId));
      expect(planned).toBe(10);
      expect(results).toHaveLength(10);
      const user1 = results.filter((r) => r.userIndex === 1);
      const pair = user1.filter((r) => r.executionNumber === 1);
      // Both APIs of the parallel stage start before either finishes.
      expect(Math.max(...pair.map((r) => r.startedAt!.getTime()))).toBeLessThanOrEqual(Math.min(...pair.map((r) => r.finishedAt!.getTime())));
      expect(user1.filter((r) => r.execListItemId === b).map((r) => r.executionNumber).sort()).toEqual([1, 2, 3, 4]);
    } finally {
      await caller.updatePlan({ id: listId, plan: null });
    }
  });
});
