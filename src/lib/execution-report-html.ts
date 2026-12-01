import { buildExecutionReport, executionColumnTotal, executionHeat, executionReportKpis, executionReportTotals, executionStartedAt, formatExecutionDateTime, heatColor, resultStages, stageResults, type ReportResult } from "./execution-report";
import { buildExecutionWaterfall, waterfallColor } from "./execution-waterfall";

export const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const sec = (value: number | null) => value == null ? "" : value.toFixed(3);

type Report = ReturnType<typeof buildExecutionReport>;
type Waterfall = ReturnType<typeof buildExecutionWaterfall>;

const isFailure = (result: ReportResult) => result.statusCode == null || result.statusCode >= 400;

function summaryCards(results: ReportResult[], spanMs: number): string {
  const failed = results.filter(isFailure).length;
  const total = results.reduce((sum, r) => sum + r.latencyMs, 0);
  const max = results.reduce((m, r) => Math.max(m, r.latencyMs), 0);
  const cards: [string, string, string][] = [
    ["Calls", String(results.length), ""],
    ["Failed", String(failed), failed ? "bad" : "ok"],
    ["Avg latency", results.length ? `${sec(total / results.length / 1000)} s` : "–", ""],
    ["Max latency", results.length ? `${sec(max / 1000)} s` : "–", ""],
    ["Timeline span", `${sec(spanMs / 1000)} s`, ""],
  ];
  return `<div class="cards">${cards.map(([label, value, tone]) => `<div class="stat ${tone}"><span>${label}</span><strong>${value}</strong></div>`).join("")}</div>`;
}

function statsTable(report: Report, showStage: boolean): string {
  if (!report.rows.length) return '<p class="empty">No attributed results.</p>';
  const heat = report.columns.map((n) => executionHeat(report.rows, n));
  const head = `<tr><th class="sticky">API</th>${report.columns.map((n) => `<th class="num">Exec ${n} (s)</th>`).join("")}${
    report.columns.map((n) => `<th>Status ${n}</th>`).join("")}${
    ["Total", "Min", "Avg", "Max"].map((label) => `<th class="num kh">${label}</th>`).join("")}${
    report.columns.map((n) => `<th>Started ${n}</th>`).join("")}</tr>`;
  const body = report.rows.map((row) => `<tr><th scope="row" class="sticky" title="${esc(row.url)}"><span class="api">${esc(row.api)}</span><span class="badge">${esc(row.method)}</span><small>${esc(row.userName)}${showStage && row.stage ? ` · ${esc(row.stage)}` : ""}</small></th>${
    report.columns.map((n, index) => {
      const r = row.executions.get(n);
      if (!r) return '<td class="num"></td>';
      const level = heat[index](r.latencyMs);
      return `<td class="num"${level == null ? "" : ` style="background:#${heatColor(level)};color:#18181b"`}>${sec(r.latencyMs / 1000)}</td>`;
    }).join("")}${
    report.columns.map((n) => {
      const r = row.executions.get(n);
      if (!r) return "<td></td>";
      const status = r.statusCode == null ? "Error" : String(r.statusCode);
      return `<td${isFailure(r) ? ' class="fail"' : ""} title="${esc(r.error ?? "")}"><span class="dot" style="background:#${waterfallColor(r.statusCode)}"></span>${esc(status)}</td>`;
    }).join("")}${executionReportKpis(row).map((k) => `<td class="num kpi">${sec(k.seconds)}</td>`).join("")}${
    report.columns.map((n) => {
      const r = row.executions.get(n);
      const started = r && executionStartedAt(r);
      return `<td>${started ? esc(formatExecutionDateTime(started)) : ""}</td>`;
    }).join("")}</tr>`).join("");
  const foot = `<tr><th class="sticky">Total</th>${report.columns.map((n) => `<th class="num">${sec(executionColumnTotal(report.rows, n))}</th>`).join("")}${
    report.columns.map(() => "<th></th>").join("")}${
    executionReportTotals(report.rows).map((k) => `<th class="num">${sec(k.seconds)}</th>`).join("")}${
    report.columns.map(() => "<th></th>").join("")}</tr>`;
  return `<div class="scroll"><table><thead>${head}</thead><tbody>${body}</tbody><tfoot>${foot}</tfoot></table></div>`;
}

/** Bar offsets are relative to the waterfall's own origin, so the same markup serves absolute and relative views. */
function waterfallTable(waterfall: Waterfall): string {
  if (!waterfall.bars.length) return '<p class="empty">No timestamps are available for this run.</p>';
  const scale = Math.max(1, waterfall.totalMs);
  const axis = `<div class="axis">${[0, 1, 2, 3, 4, 5].map((i) => `<span style="left:${i * 20}%">${(scale * i / 5 / 1000).toFixed(2)} s</span>`).join("")}</div>`;
  const rows = waterfall.bars.map((bar) => `<tr><th scope="row" class="sticky"><span class="api">${esc(bar.requestName)}</span>${
    bar.executionNumber != null ? `<span class="badge">#${bar.executionNumber}</span>` : ""}<small>${esc(bar.profile)}</small></th><td class="num">${sec(bar.offsetMs / 1000)}</td><td class="num">${sec(bar.durationMs / 1000)}</td><td class="track"><div class="bar" style="left:${(bar.offsetMs / scale) * 100}%;width:max(3px,${(bar.durationMs / scale) * 100}%);background:#${waterfallColor(bar.statusCode)}" title="${esc(`${bar.method} ${bar.url} · ${bar.statusCode ?? bar.error ?? "Error"}`)}"></div></td></tr>`).join("");
  return `${waterfall.estimated ? '<p class="hint">Older start times are estimated.</p>' : ""}${
    waterfall.omitted > 0 ? `<p class="hint">${waterfall.omitted} calls have no timing information and are not plotted.</p>` : ""}<div class="scroll"><table class="wf"><thead><tr><th class="sticky">API</th><th class="num">Start (s)</th><th class="num">Duration (s)</th><th class="track-h">${axis}</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function section(report: Report, results: ReportResult[], runStartedAt: Date | string, heading: string, index: number, includeWaterfall: boolean, wholeRun = false): string {
  // A null origin makes offsets relative to the first call of the section.
  const absolute = buildExecutionWaterfall(results, runStartedAt);
  const relative = buildExecutionWaterfall(results, null);
  const id = wholeRun ? "stage-all" : `stage-${index}`;
  const ofStage = Boolean(heading) && !wholeRun;
  const waterfalls = ofStage
    ? `<div class="tabs"><input type="radio" name="${id}-wf" id="${id}-abs" class="t-abs" checked><label for="${id}-abs" class="l-abs">Absolute · whole run</label><input type="radio" name="${id}-wf" id="${id}-rel" class="t-rel"><label for="${id}-rel" class="l-rel">Relative · within stage</label>`
      + `<div class="pane p-abs"><p class="hint">When each call happened in the whole execution list (0–${sec(absolute.totalMs / 1000)} s from run start).</p>${waterfallTable(absolute)}</div>`
      + `<div class="pane p-rel"><p class="hint">How the calls performed inside this stage (0–${sec(relative.totalMs / 1000)} s from the stage's first call).</p>${waterfallTable(relative)}</div></div>`
    : `<p class="hint">0–${sec(absolute.totalMs / 1000)} s from run start.</p>${waterfallTable(absolute)}`;
  return `<section class="card" id="${id}">${heading ? `<h2>${esc(heading)}</h2>` : ""}${summaryCards(results, ofStage ? relative.totalMs : absolute.totalMs)}
<h3>Statistics <small>seconds per execution; darker cells are slower</small></h3>${statsTable(report, !ofStage)}${includeWaterfall ? `
<h3>Waterfall</h3>${waterfalls}` : ""}</section>`;
}

/** One statistics table and one waterfall per stage, preceded by an "All stages" section; one section when the run has no stages. */
export function executionReportHtml(report: ReturnType<typeof buildExecutionReport>, runStartedAt: Date | string, results: ReportResult[], title: string, includeWaterfall = true): string {
  const stages = resultStages(results);
  const grouped = stages.length > 1;
  const content = grouped
    ? section(report, results, runStartedAt, "All stages", 0, includeWaterfall, true) + stages.map((stage, index) => {
        const own = stageResults(results, stage);
        return section(buildExecutionReport(own, null), own, runStartedAt, stage, index, includeWaterfall);
      }).join("")
    : section(report, results, runStartedAt, "", 0, includeWaterfall);
  const nav = grouped ? `<nav><a href="#stage-all">All stages</a>${stages.map((stage, index) => `<a href="#stage-${index}">${esc(stage)}</a>`).join("")}</nav>` : "";
  const legend = [["2xx", "16A34A"], ["4xx", "EA580C"], ["5xx / error", "DC2626"], ["Other", "64748B"]]
    .map(([label, color]) => `<span><i style="background:#${color}"></i>${label}</span>`).join("");
  const overall = grouped ? summaryCards(results, buildExecutionWaterfall(results, runStartedAt).totalMs) : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${REPORT_CSS}</style></head><body>
<header><h1>${esc(title)}</h1><p>Started ${esc(new Date(runStartedAt).toLocaleString())} · times in seconds</p><div class="legend">${legend}</div>${overall}</header>${nav}
<main>${content}</main>
</body></html>`;
}

export const REPORT_CSS = `
:root{color-scheme:light dark;--bg:#f4f4f5;--card:#fff;--fg:#18181b;--muted:#71717a;--line:#e4e4e7;--head:#f4f4f5;--accent:#2563eb;--ok:#16a34a;--bad:#dc2626;--grid:#e4e4e7}
@media(prefers-color-scheme:dark){:root{--bg:#09090b;--card:#111113;--fg:#e4e4e7;--muted:#a1a1aa;--line:#27272a;--head:#18181b;--accent:#3b82f6;--grid:#27272a}}
*{box-sizing:border-box}
body{margin:0;font:13px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg);color:var(--fg)}
header,main{max-width:1400px;margin:0 auto;padding:0 24px}header{padding-top:28px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:18px;margin:0 0 14px}h3{font-size:13px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);margin:22px 0 8px}
h3 small{text-transform:none;letter-spacing:0;font-weight:400;margin-left:8px}
p{color:var(--muted);margin:4px 0}.hint{margin:6px 0 10px}.empty{padding:12px 0}
.legend{display:flex;gap:14px;margin:10px 0 16px;color:var(--muted)}.legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px}
nav{position:sticky;top:0;z-index:5;display:flex;gap:6px;flex-wrap:wrap;padding:10px 24px;background:var(--bg);border-bottom:1px solid var(--line)}
nav a{padding:4px 12px;border:1px solid var(--line);border-radius:999px;background:var(--card);color:var(--fg);text-decoration:none}nav a:hover{border-color:var(--accent);color:var(--accent)}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:20px;margin:20px auto;scroll-margin-top:60px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:6px}
.stat{border:1px solid var(--line);border-radius:8px;padding:10px 14px;background:var(--head)}.stat span{display:block;color:var(--muted);font-size:11px;text-transform:uppercase;letter-spacing:.05em}
.stat strong{font-size:20px;font-variant-numeric:tabular-nums}.stat.bad strong{color:var(--bad)}.stat.ok strong{color:var(--ok)}
.scroll{overflow-x:auto;border:1px solid var(--line);border-radius:8px}
table{border-collapse:separate;border-spacing:0;width:100%;font-variant-numeric:tabular-nums}
th,td{padding:6px 10px;text-align:left;white-space:nowrap;border-bottom:1px solid var(--line);vertical-align:middle}
tbody tr:last-child>*{border-bottom:0}tbody tr:hover>*{background-color:var(--head)}
thead th,tfoot th{background:var(--head);font-weight:600}thead th{position:sticky;top:0}tfoot th{border-top:2px solid var(--line);border-bottom:0}
.sticky{position:sticky;left:0;z-index:1;background:var(--card);min-width:200px;border-right:1px solid var(--line)}thead .sticky,tfoot .sticky{background:var(--head)}
.num{text-align:right}.kh{color:var(--accent)}td.kpi{font-weight:600;background:color-mix(in srgb,var(--ok) 8%,transparent)}
.api{font-weight:600;margin-right:6px}.badge{display:inline-block;padding:0 6px;border-radius:4px;background:var(--head);border:1px solid var(--line);color:var(--muted);font-size:11px;font-weight:600}
th small,td small{display:block;color:var(--muted);font-size:11px;font-weight:400}td small.st{color:var(--bad);font-weight:600}
td.fail{color:var(--bad);font-weight:600}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px}
.wf td.num{width:1%}.track-h{width:100%;min-width:420px;padding:0 24px 0 10px}
.axis{position:relative;height:18px;font-size:11px;font-weight:400;color:var(--muted)}.axis span{position:absolute;top:0;transform:translateX(-50%)}.axis span:first-child{transform:none}.axis span:last-child{transform:translateX(-100%)}
.track{position:relative;width:100%;min-width:420px;height:30px;background:linear-gradient(to right,var(--grid) 1px,transparent 1px) 0 0/20% 100%}
.bar{position:absolute;top:8px;bottom:8px;border-radius:3px;min-width:3px}
.tabs>input{position:absolute;opacity:0;pointer-events:none}
.tabs>label{display:inline-block;padding:6px 16px;border:1px solid var(--line);cursor:pointer;color:var(--muted);user-select:none}
.tabs>label.l-abs{border-radius:6px 0 0 6px}.tabs>label.l-rel{border-radius:0 6px 6px 0;margin-left:-1px}
.tabs>input:focus-visible+label{outline:2px solid var(--accent);outline-offset:2px}
.tabs>.pane{display:none;margin-top:8px}
.t-abs:checked~.p-abs,.t-rel:checked~.p-rel{display:block}
.t-abs:checked~.l-abs,.t-rel:checked~.l-rel{background:var(--accent);border-color:var(--accent);color:#fff}
@media print{nav{display:none}.tabs>.pane{display:block!important}.tabs>input,.tabs>label{display:none}.card{break-inside:avoid-page}}
`;
