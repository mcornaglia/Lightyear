import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { buildExecutionWaterfall, groupWaterfallByUser, waterfallColor } from "@/lib/execution-waterfall";
import { buildExecutionReport } from "@/lib/execution-report";
import type { ReportResult } from "@/lib/execution-report";
import { executionReportExcel } from "@/lib/execution-report-excel";

const origin = new Date("2026-10-13T12:00:00Z");
const call = (id: number, startMs: number, durationMs: number, extra: Partial<ReportResult> = {}): ReportResult => ({
  id, userIndex: id, userName: `Profile ${id}`, execListItemId: 1, requestId: 1, instanceId: null,
  requestName: "API A", method: "GET", url: "http://localhost/a", executionNumber: 1,
  statusCode: 200, error: null, latencyMs: durationMs,
  startedAt: new Date(origin.getTime() + startMs), finishedAt: new Date(origin.getTime() + startMs + durationMs),
  ...extra,
});

describe("execution waterfall", () => {
  it("groups all API executions by user without merging duplicate profile names or changing timings", () => {
    const waterfall = buildExecutionWaterfall([
      call(1, 0, 1000, { userIndex: 1, userName: "Same name" }),
      call(2, 0, 2000, { userIndex: 2, userName: "Same name" }),
      call(3, 1500, 500, { userIndex: 1, requestName: "API B", executionNumber: 2 }),
      call(4, 2500, 0, { userIndex: null }), call(5, 3000, 100, { userIndex: null }),
    ], origin);
    const groups = groupWaterfallByUser(waterfall.bars);
    expect(groups).toHaveLength(4);
    expect(groups[0].bars.map((bar) => [bar.id, bar.offsetMs, bar.durationMs])).toEqual([[1, 0, 1000], [3, 1500, 500]]);
    expect(groups[0].durationMs).toBe(1500);
    expect(groups[1].bars.map((bar) => bar.id)).toEqual([2]);
    expect(groups[2].bars).toHaveLength(1);
    expect(groups[3].bars).toHaveLength(1);
    expect(groups.flatMap((group) => group.bars)).toHaveLength(5);
    expect(groupWaterfallByUser(waterfall.bars.filter((bar) => bar.requestName === "API B"))[0].durationMs).toBe(500);
  });
  it("sorts by start time and preserves overlapping calls and ramp gaps", () => {
    const waterfall = buildExecutionWaterfall([call(3, 4000, 1000), call(2, 500, 2000), call(1, 0, 2000)], origin);
    expect(waterfall.bars.map((bar) => [bar.id, bar.offsetMs, bar.durationMs])).toEqual([
      [1, 0, 2000], [2, 500, 2000], [3, 4000, 1000],
    ]);
    expect(waterfall.totalMs).toBe(5000);
    expect(waterfall.estimated).toBe(false);
  });

  it("labels legacy estimates, preserves zero duration, and omits calls without timestamps", () => {
    const waterfall = buildExecutionWaterfall([
      call(1, 0, 1000, { startedAt: null, finishedAt: null, createdAt: new Date(origin.getTime() + 1500) }),
      call(2, 2000, 0), call(3, 0, 1000, { startedAt: null, finishedAt: null }),
    ], origin);
    expect(waterfall.bars[0]).toMatchObject({ offsetMs: 500, durationMs: 1000, estimated: true });
    expect(waterfall.bars[1].durationMs).toBe(0);
    expect(waterfall.omitted).toBe(1);
    expect(waterfall.estimated).toBe(true);
    expect(buildExecutionWaterfall([], origin).bars).toEqual([]);
  });

  it("exports every call on a Waterfall sheet with offsets, duration, status colors and notes", async () => {
    const results = [call(2, 1000, 1000, { statusCode: 503, error: "unavailable" }), call(1, 0, 2000)];
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await executionReportExcel(buildExecutionReport(results, 1), origin, results));
    const sheet = workbook.getWorksheet("Waterfall")!;
    expect(sheet.rowCount).toBe(5);
    expect(sheet.getCell("A4").value).toBe("Profile 1");
    expect(sheet.getCell("F4").value).toBe(0);
    expect(sheet.getCell("G4").value).toBe(2);
    expect(sheet.getCell("F5").value).toBe(1);
    expect(sheet.getCell("G5").value).toBe(1);
    expect(sheet.getCell("H5").value).toBe(503);
    expect(sheet.getCell("H5").note).toBe("unavailable");
    expect(sheet.getCell("I4").fill).toMatchObject({ fgColor: { argb: "FF16A34A" } });
    expect(sheet.getRow(5).getCell(59).fill).toMatchObject({ fgColor: { argb: "FFDC2626" } });
    expect(sheet.getCell("I5").fill).not.toMatchObject({ pattern: "solid" });
    expect(sheet.getCell("G4").numFmt).toBe("0.000");
    expect(sheet.views[0]).toMatchObject({ state: "frozen", xSplit: 8, ySplit: 3 });
    expect(waterfallColor(404)).toBe("EA580C");
    expect(waterfallColor(null)).toBe("DC2626");
    expect(waterfallColor(302)).toBe("64748B");
  });
});
