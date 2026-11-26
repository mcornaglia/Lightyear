import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { runResults, runs } from "@db/schema";
import { compareRuns, comparisonCsv, comparisonTable } from "@/lib/execution-compare";
import type { ReportResult } from "@/lib/execution-report";

vi.stubEnv("SQLITE_PATH", ":memory:");
const { getDb } = await import("./queries/connection");
const { runsRouter } = await import("./runRouter");
const caller = runsRouter.createCaller({ req: new Request("http://localhost"), resHeaders: new Headers() });
const db = getDb();

const result = (id: number, latencyMs: number, name = "API A"): ReportResult => ({
  id, userIndex: 1, userName: "P1", execListItemId: 1, requestId: 1, instanceId: null, requestName: name,
  method: "GET", url: `http://localhost/${name}`, executionNumber: id, statusCode: 200, error: null, latencyMs, stageName: "S1",
});

describe("run history records", () => {
  it("renames a run, clears its label, and rejects unknown runs", async () => {
    const [run] = await db.insert(runs).values({ triggerType: "list", finishedAt: new Date() }).returning();
    await caller.rename({ runId: run.id, label: "  Before cache  " });
    expect((await caller.get({ runId: run.id })).run.label).toBe("Before cache");
    await caller.rename({ runId: run.id, label: "" });
    expect((await caller.get({ runId: run.id })).run.label).toBeNull();
    await expect(caller.rename({ runId: 999999, label: "x" })).rejects.toThrow("not found");
  });

  it("deletes a run together with its results and nothing else", async () => {
    const [keep, drop] = await db.insert(runs).values([{ triggerType: "list" }, { triggerType: "list" }]).returning();
    const row = (runId: number) => ({ runId, requestName: "A", method: "GET", url: "http://x", latencyMs: 5 });
    await db.insert(runResults).values([row(keep.id), row(drop.id), row(drop.id)]);
    await caller.delete({ runId: drop.id });
    expect(await db.select().from(runs).where(eq(runs.id, drop.id))).toHaveLength(0);
    expect(await db.select().from(runResults).where(eq(runResults.runId, drop.id))).toHaveLength(0);
    expect(await db.select().from(runResults).where(eq(runResults.runId, keep.id))).toHaveLength(1);
    await expect(caller.delete({ runId: drop.id })).rejects.toThrow("not found");
  });
});

describe("comparison export", () => {
  const comparison = compareRuns([result(1, 1000), result(2, 200, "=SUM(A1)")], [result(3, 1500), result(4, 100, "=SUM(A1)")]);

  it("writes seconds, a signed-neutral change and a total row", () => {
    const table = comparisonTable(comparison);
    expect(table[0].slice(4, 10)).toEqual([1, 1, 1, 1.5, 0.5, 50]);
    expect(table[table.length - 1][1]).toBe("All APIs");
  });

  it("emits one CSV line per API plus header and total, neutralising formulas", () => {
    const lines = comparisonCsv(comparison).split("\r\n");
    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain('"Avg change (%)"');
    expect(lines.some((line) => line.includes("\"'=SUM(A1)\""))).toBe(true);
    expect(lines[1]).toContain("Slower");
  });
});
