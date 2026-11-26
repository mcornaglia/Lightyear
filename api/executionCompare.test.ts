import { describe, expect, it } from "vitest";
import { compareRuns, timingDelta, timingStats } from "@/lib/execution-compare";
import type { ReportResult } from "@/lib/execution-report";

const call = (id: number, latencyMs: number, extra: Partial<ReportResult> = {}): ReportResult => ({
  id, userIndex: 1, userName: "P1", execListItemId: 1, requestId: 1, instanceId: null,
  requestName: "API A", method: "GET", url: "http://localhost/a", executionNumber: id,
  statusCode: 200, error: null, latencyMs, stageName: "Stage 1", ...extra,
});

describe("execution comparison", () => {
  it("computes count, failures, average, extremes and p95", () => {
    const stats = timingStats([call(1, 100), call(2, 300), call(3, 200, { statusCode: 500 })])!;
    expect(stats).toMatchObject({ count: 3, failed: 1, avgMs: 200, minMs: 100, maxMs: 300, p95Ms: 300 });
    expect(timingStats([])).toBeNull();
  });

  it("only flags changes beyond both the percentage and millisecond thresholds", () => {
    expect(timingDelta(1000, 1200)).toMatchObject({ ms: 200, pct: 20, verdict: "worse" });
    expect(timingDelta(1000, 700).verdict).toBe("better");
    expect(timingDelta(1000, 1030).verdict).toBe("same");
    expect(timingDelta(5, 9).verdict).toBe("same");
    expect(timingDelta(0, 500)).toMatchObject({ pct: null, verdict: "worse" });
  });

  it("matches APIs across runs, ranks regressions first and lists unmatched APIs last", () => {
    const b = call(10, 0, { requestName: "API B", url: "http://localhost/b" });
    const base = [call(1, 1000), call(2, 1000), { ...b, id: 3, latencyMs: 500 }, call(4, 100, { requestName: "Gone", url: "http://localhost/gone" })];
    const current = [call(5, 500), call(6, 500), { ...b, id: 7, latencyMs: 900 }, call(8, 50, { requestName: "New", url: "http://localhost/new" })];
    const { rows, counts, overall } = compareRuns(base, current);
    expect(rows.map((row) => row.api)).toEqual(["API B", "API A", "Gone", "New"]);
    expect(rows[0].avg).toMatchObject({ ms: 400, verdict: "worse" });
    expect(rows[1].avg).toMatchObject({ ms: -500, pct: -50, verdict: "better" });
    expect(rows[2].current).toBeNull();
    expect(rows[3].base).toBeNull();
    expect(counts).toEqual({ worse: 1, better: 1, same: 0, added: 1, removed: 1 });
    expect(overall.base?.count).toBe(4);
  });
});
