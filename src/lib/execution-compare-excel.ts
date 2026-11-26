import ExcelJS from "exceljs";
import { COMPARISON_COLUMNS, comparisonTable, type ComparedRun, type Comparison } from "./execution-compare";

const FILL = { Slower: "FFFDE2E2", Faster: "FFDCFCE7" } as const;
const runLabel = (run: ComparedRun) => `#${run.id}${run.label ? ` · ${run.label}` : ""} · ${new Date(run.startedAt).toLocaleString()}`;

export async function comparisonExcel(comparison: Comparison, base: ComparedRun, current: ComparedRun): Promise<ArrayBuffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Comparison", { views: [{ state: "frozen", xSplit: 2, ySplit: 4 }] });
  sheet.addRow([`Baseline: ${runLabel(base)}`]);
  sheet.addRow([`Current: ${runLabel(current)}`]);
  sheet.addRow(["Times in seconds. Change = current - baseline: positive is slower, negative is faster."]);
  const header = sheet.addRow(COMPARISON_COLUMNS.map((column) => column.name));
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF17365D" } };
  header.alignment = { vertical: "middle", wrapText: true };
  header.height = 30;

  const table = comparisonTable(comparison);
  table.forEach((values, index) => {
    const row = sheet.addRow(values);
    const result = String(values[values.length - 1]);
    if (result in FILL) row.eachCell((cell) => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: FILL[result as keyof typeof FILL] } }; });
    if (index === table.length - 1) row.font = { bold: true };
  });
  COMPARISON_COLUMNS.forEach((column, index) => {
    const sheetColumn = sheet.getColumn(index + 1);
    sheetColumn.width = column.name === "URL" ? 40 : column.name === "API" ? 32 : column.kind === "text" ? 16 : 14;
    if (column.kind === "sec" || column.kind === "dsec") sheetColumn.numFmt = "0.000";
    if (column.kind === "pct") sheetColumn.numFmt = "0.0";
  });
  for (let r = 1; r <= 3; r++) sheet.mergeCells(r, 1, r, 8);
  sheet.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: COMPARISON_COLUMNS.length } };
  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer).buffer;
}
