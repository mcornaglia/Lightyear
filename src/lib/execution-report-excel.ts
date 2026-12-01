import ExcelJS from "exceljs";
import type { buildExecutionReport } from "./execution-report";
import { executionReportKpis, executionStartedAt, formatExecutionDateTime, resultStages, stageResults } from "./execution-report";
import type { ReportResult } from "./execution-report";
import { buildExecutionWaterfall, waterfallColor } from "./execution-waterfall";

/** Native XLSX export: keep timings numeric and names/errors as literal text. */
export async function executionReportExcel(report: ReturnType<typeof buildExecutionReport>, runStartedAt?: Date | string, results?: ReportResult[], includeWaterfall = true): Promise<ArrayBuffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Lightyear";
  const sheet = workbook.addWorksheet("Execution report", {
    views: [{ state: "frozen", xSplit: 6, ySplit: 1 }],
  });
  sheet.columns = [
    { header: "Profile", width: 24 }, { header: "Stage", width: 20 },
    { header: "API", width: 36 }, { header: "Method", width: 12 }, { header: "URL", width: 50 },
    { header: "Result", width: 20 },
    ...report.columns.map((number) => ({ header: `Execution ${number}`, width: 20 })),
    ...["Total Time", "Min", "Avg", "Max"].map((label) => ({ header: `${label} (seconds)`, width: 22 })),
  ];
  for (const row of report.rows) {
    const timingRow = sheet.addRow([row.userName, row.stage, row.api, row.method, row.url, "Time (seconds)",
      ...report.columns.map((number) => {
        const result = row.executions.get(number);
        return result ? result.latencyMs / 1000 : null;
      }), ...executionReportKpis(row).map(({ seconds }) => seconds)]);
    const statusRow = sheet.addRow([null, null, null, null, null, "Status",
      ...report.columns.map((number) => {
        const result = row.executions.get(number);
        return result ? result.statusCode ?? "Error" : null;
      })]);
    const startedRow = sheet.addRow([null, null, null, null, null, "Started at",
      ...report.columns.map((number) => {
        const result = row.executions.get(number);
        const started = result && executionStartedAt(result);
        return started ? formatExecutionDateTime(started) : null;
      })]);
    for (let column = 1; column <= 5; column++) {
      sheet.mergeCells(timingRow.number, column, startedRow.number, column);
      timingRow.getCell(column).alignment = { vertical: "middle", wrapText: true };
    }
    report.columns.forEach((number, index) => {
      timingRow.getCell(index + 7).numFmt = "0.000";
      const result = row.executions.get(number);
      const statusCell = statusRow.getCell(index + 7);
      const status = result?.statusCode;
      const background = status != null
        ? status >= 200 && status < 300 ? "FFC6EFCE"
          : status >= 400 && status < 500 ? "FFF4B183"
          : status >= 500 && status < 600 ? "FFFFC7CE"
          : null
        : null;
      if (background) {
        statusCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: background } };
      }
      // Preserve failure details without adding another row or column.
      if (result?.error) statusCell.note = result.error;
    });
    executionReportKpis(row).forEach((_, index) => {
      const column = 7 + report.columns.length + index;
      sheet.mergeCells(timingRow.number, column, startedRow.number, column);
      const cell = timingRow.getCell(column);
      cell.numFmt = "0.000";
      cell.alignment = { vertical: "middle", horizontal: "right" };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDCE6F1" } };
      cell.font = { bold: true, color: { argb: "FF17365D" } };
    });
  }
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF312E81" } };
  header.alignment = { vertical: "middle" };
  header.height = 28;
  for (let column = 7 + report.columns.length; column <= sheet.columnCount; column++) {
    header.getCell(column).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF17365D" } };
  }
  // Ordinary row filters would split each timing/status pair apart.
  const allResults = results ?? report.rows.flatMap((row) => [...row.executions.values()]);
  if (includeWaterfall) {
    addWaterfallSheet(workbook, buildExecutionWaterfall(allResults, runStartedAt));
    const stages = resultStages(allResults);
    if (stages.length > 1) stages.forEach((stage, index) => {
      const name = `WF ${index + 1} ${stage}`.replace(/[\\/?*[\]:]/g, " ").slice(0, 31);
      addWaterfallSheet(workbook, buildExecutionWaterfall(stageResults(allResults, stage), null), name, `Relative waterfall for stage "${stage}" (from stage start)`);
    });
  }
  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer).buffer;
}

function addWaterfallSheet(workbook: ExcelJS.Workbook, waterfall: ReturnType<typeof buildExecutionWaterfall>, name = "Waterfall", title = "API execution waterfall (whole run timeline)") {
  const sheet = workbook.addWorksheet(name, { views: [{ state: "frozen", xSplit: 8, ySplit: 3 }] });
  const slices = 100;
  const scale = Math.max(1, waterfall.totalMs);
  sheet.columns = [{ width: 24 }, { width: 20 }, { width: 36 }, { width: 12 }, { width: 14 },
    { width: 18 }, { width: 18 }, { width: 12 }, ...Array.from({ length: slices }, () => ({ width: 2 }))];
  sheet.addRow([`${title} · 0–${(scale / 1000).toFixed(3)} seconds · Green: 2xx; Orange: 4xx; Red: 5xx / errors; Grey: other.${waterfall.estimated ? " Older start times are estimated." : ""}`]);
  sheet.mergeCells(1, 1, 1, slices + 8);
  sheet.getRow(1).height = 28;
  sheet.addRow([`Bars use ${slices} time slices. Exact start offsets and durations are listed at the left.`]);
  sheet.mergeCells(2, 1, 2, 8);
  for (let tick = 0; tick < 10; tick++) {
    const column = 9 + tick * 10;
    sheet.mergeCells(2, column, 2, column + 9);
    sheet.getRow(2).getCell(column).value = `${(scale * tick / 10 / 1000).toFixed(3)} s`;
  }
  const header = sheet.addRow(["Profile", "Stage", "API", "Method", "Execution", "Start (seconds)", "Duration (seconds)", "Status"]);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF17365D" } };
  header.height = 24;
  for (const bar of waterfall.bars) {
    const row = sheet.addRow([bar.profile, bar.stage, bar.requestName, bar.method, bar.executionNumber,
      bar.offsetMs / 1000, bar.durationMs / 1000, bar.statusCode ?? "Error"]);
    row.height = 20;
    row.getCell(6).numFmt = "0.000";
    row.getCell(7).numFmt = "0.000";
    if (bar.estimated) row.getCell(6).note = "Estimated start: completion timestamp minus measured duration.";
    if (bar.error) row.getCell(8).note = bar.error;
    const first = Math.min(slices - 1, Math.floor(bar.offsetMs / scale * slices));
    const end = Math.min(slices, Math.max(first + 1, Math.ceil((bar.offsetMs + bar.durationMs) / scale * slices)));
    for (let slice = first; slice < end; slice++) {
      row.getCell(slice + 9).fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${waterfallColor(bar.statusCode)}` } };
    }
    row.getCell(first + 9).note = `Start: ${(bar.offsetMs / 1000).toFixed(3)}s; duration: ${(bar.durationMs / 1000).toFixed(3)}s${bar.estimated ? "; estimated start" : ""}.`;
  }
  if (waterfall.bars.length === 0) sheet.addRow(["No timestamps are available for this run."]);
  else if (waterfall.omitted > 0) sheet.addRow([`${waterfall.omitted} calls have no timing information and are not plotted.`]);
}
