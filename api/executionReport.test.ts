import { describe, expect, it } from "vitest";
import { buildExecutionReport, executionReportCsv, executionReportKpis, executionReportTotals, executionColumnTotal } from "@/lib/execution-report";
import type { ReportResult } from "@/lib/execution-report";
import ExcelJS from "exceljs";
import { executionReportExcel } from "@/lib/execution-report-excel";

const result = (changes: Partial<ReportResult>): ReportResult => ({
  id: 1, userIndex: 1, userName: "Alice", execListItemId: 10, requestId: 5, instanceId: null,
  requestName: "API A", method: "GET", url: "http://localhost/a", executionNumber: 1,
  latencyMs: 1234, statusCode: 200, error: null, ...changes,
});

describe("execution report", () => {
  it("groups shuffled results by user and API with explicit execution columns", () => {
    const report = buildExecutionReport([
      result({ userIndex: 2, executionNumber: 2, latencyMs: 2500 }),
      result({ executionNumber: 2, latencyMs: 2000 }),
      result({}), result({ userIndex: 2 }),
      result({ execListItemId: 11, instanceId: 9 }),
    ], 2);
    expect(report.columns).toEqual([1, 2]);
    expect(report.rows).toHaveLength(3);
    expect(report.rows[0].executions.get(1)?.latencyMs).toBe(1234);
    expect(report.rows[0].executions.get(2)?.latencyMs).toBe(2000);
    expect(report.rows[2].userIndex).toBe(2);
    expect(report.rows[2].executions.get(2)?.latencyMs).toBe(2500);
  });

  it("exports seconds, statuses, failures and quoted names safely", () => {
    const report = buildExecutionReport([result({ requestName: '=API,"A"', statusCode: null, error: "timeout\nretry" })], 2);
    const csv = executionReportCsv(report);
    expect(csv.split("\r\n")[0]).toMatch(/^"Profile","Stage","API","Method","URL",/);
    expect(csv.split("\r\n")[0]).not.toContain('"User"');
    expect(csv).toContain('"Execution 2 (seconds)"');
    expect(csv).toContain('"\'=API,""A"""');
    expect(csv).toContain('1.234,"Error","timeout\nretry",,,');
  });

  it("does not invent users for legacy results", () => {
    expect(buildExecutionReport([result({ userIndex: null, executionNumber: null })], null).rows).toEqual([]);
  });

  it("exports two-row XLSX entries with timings and statuses in shared execution columns", async () => {
    const report = buildExecutionReport([
      result({ requestName: '=API,"A"', latencyMs: 0 }),
      result({ requestName: '=API,"A"', executionNumber: 2, latencyMs: 1234, statusCode: null, error: "timeout" }),
      result({ userIndex: 2, userName: "Bob", requestName: '=API,"A"' }),
    ], 2);
    const buffer = await executionReportExcel(report);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const sheet = workbook.getWorksheet("Execution report")!;
    expect(sheet.rowCount).toBe(7);
    expect(sheet.columnCount).toBe(12);
    expect(sheet.getCell("A1").value).toBe("Profile");
    expect(sheet.getCell("B1").value).toBe("Stage");
    expect(sheet.getCell("A2").value).toBe("Alice");
    expect(sheet.getCell("A3").isMerged).toBe(true);
    expect(sheet.getCell("A3").master.address).toBe("A2");
    expect(sheet.getCell("C2").value).toBe('=API,"A"');
    expect(sheet.getCell("C3").master.address).toBe("C2");
    expect(sheet.getCell("E3").master.address).toBe("E2");
    expect(sheet.getCell("G1").value).toBe("Execution 1");
    expect(sheet.getCell("H1").value).toBe("Execution 2");
    expect(sheet.getCell("F2").value).toBe("Time (seconds)");
    expect(sheet.getCell("F3").value).toBe("Status");
    expect(sheet.getCell("G2").value).toBe(0);
    expect(sheet.getCell("G3").value).toBe(200);
    expect(sheet.getCell("G3").numFmt).not.toBe("0.000");
    expect(sheet.getCell("H2").value).toBe(1.234);
    expect(sheet.getCell("H2").numFmt).toBe("0.000");
    expect(sheet.getCell("H3").value).toBe("Error");
    expect(sheet.getCell("H3").note).toBe("timeout");
    expect(sheet.getCell("F4").value).toBe("Started at");
    expect(sheet.getCell("A4").master.address).toBe("A2");
    expect(sheet.getCell("A5").value).toBe("Bob");
    expect(sheet.getCell("A6").master.address).toBe("A5");
    expect(sheet.getCell("H5").value).toBeNull();
    expect(sheet.getCell("H6").value).toBeNull();
    expect(sheet.views[0]).toMatchObject({ state: "frozen", xSplit: 6, ySplit: 1 });
    expect(sheet.autoFilter).toBeUndefined();
    expect(sheet.getCell("I1").value).toBe("Total Time (seconds)");
    expect(sheet.getCell("I2").value).toBe(1.234);
    expect(sheet.getCell("J2").value).toBe(0);
    expect(sheet.getCell("K2").value).toBe(0.617);
    expect(sheet.getCell("L2").value).toBe(1.234);
    expect(sheet.getCell("I3").master.address).toBe("I2");
    expect(sheet.getCell("I5").value).toBe(1.234);
    expect(sheet.getCell("J5").value).toBe(1.234);
    expect(sheet.getCell("K5").value).toBe(1.234);
    expect(sheet.getCell("L5").value).toBe(1.234);
    expect(sheet.getCell("I2").numFmt).toBe("0.000");
    expect(sheet.getCell("I2").fill).toMatchObject({ fgColor: { argb: "FFDCE6F1" } });
  });

  it("colors Excel status backgrounds by HTTP range without coloring timing or missing cells", async () => {
    const cases = [
      { status: 199, color: null },
      { status: 200, color: "FFC6EFCE" },
      { status: 299, color: "FFC6EFCE" },
      { status: 300, color: null },
      { status: 399, color: null },
      { status: 400, color: "FFF4B183" },
      { status: 499, color: "FFF4B183" },
      { status: 500, color: "FFFFC7CE" },
      { status: 599, color: "FFFFC7CE" },
      { status: 600, color: null },
      { status: null, color: null },
    ];
    const report = buildExecutionReport(cases.map((entry, index) =>
      result({ executionNumber: index + 1, statusCode: entry.status })), cases.length + 1);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await executionReportExcel(report));
    const sheet = workbook.getWorksheet("Execution report")!;
    cases.forEach((entry, index) => {
      const fill = sheet.getRow(3).getCell(index + 7).fill;
      if (entry.color) {
        expect(fill).toMatchObject({ type: "pattern", pattern: "solid", fgColor: { argb: entry.color } });
      } else {
        expect(fill).not.toMatchObject({ pattern: "solid" });
      }
      expect(sheet.getRow(2).getCell(index + 7).fill).not.toMatchObject({ pattern: "solid" });
      expect(sheet.getRow(3).getCell(index + 7).value).toBe(entry.status ?? "Error");
    });
    expect(sheet.getRow(3).getCell(cases.length + 7).fill).not.toMatchObject({ pattern: "solid" });
  });

  it("calculates KPIs independently per user/API, including zeros and failures but excluding missing calls", () => {
    const report = buildExecutionReport([
      result({ latencyMs: 0 }),
      result({ executionNumber: 2, latencyMs: 3000, statusCode: 500 }),
      result({ userIndex: 2, latencyMs: 6000, statusCode: null, error: "timeout" }),
      result({ execListItemId: 11, requestName: "API B", latencyMs: 1000 }),
    ], 3);
    expect(executionReportKpis(report.rows[0])).toEqual([
      { label: "Total Time", seconds: 3 }, { label: "Min", seconds: 0 },
      { label: "Avg", seconds: 1.5 }, { label: "Max", seconds: 3 },
    ]);
    expect(executionReportKpis(report.rows[1]).map((kpi) => kpi.seconds)).toEqual([1, 1, 1, 1]);
    expect(executionReportKpis(report.rows[2]).map((kpi) => kpi.seconds)).toEqual([6, 6, 6, 6]);
    const csvLines = executionReportCsv(report).split("\r\n");
    expect(csvLines).toHaveLength(4);
    expect(csvLines.slice(1).map((line) => line.split(",").slice(-4))).toEqual([
      ["3.000", "0.000", "1.500", "3.000"], ["1.000", "1.000", "1.000", "1.000"],
      ["6.000", "6.000", "6.000", "6.000"],
    ]);
    expect(csvLines.every((line) => line.split(",").length === 21)).toBe(true);
    expect(executionReportKpis({ executions: new Map() }).every((kpi) => kpi.seconds === null)).toBe(true);
  });
});

describe("execution report totals", () => {
  it("sums totals, takes min/max across rows and averages the row averages", () => {
    const report = buildExecutionReport([
      result({ latencyMs: 1000 }), result({ executionNumber: 2, latencyMs: 3000 }),
      result({ userIndex: 2, latencyMs: 500 }),
    ], 2);
    expect(executionReportTotals(report.rows).map(({ seconds }) => seconds)).toEqual([4.5, 0.5, 1.25, 3]);
    expect(report.columns.map((number) => executionColumnTotal(report.rows, number))).toEqual([1.5, 3]);
    expect(executionReportTotals([]).every(({ seconds }) => seconds == null)).toBe(true);
  });
});
