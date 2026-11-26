import { esc, REPORT_CSS } from "./execution-report-html";
import { comparisonResult, SAME_MS, SAME_PCT, timingDelta, type ComparedRun, type Comparison, type Delta } from "./execution-compare";

const sec = (ms: number | null | undefined) => ms == null ? "–" : (ms / 1000).toFixed(3);
const signed = (value: number, text: string) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${text}`;

function delta(value: Delta | null): string {
  if (!value) return "–";
  return `<span class="${value.verdict}">${signed(value.ms, sec(Math.abs(value.ms)))}${
    value.pct != null ? ` (${signed(value.pct, `${Math.abs(value.pct).toFixed(1)}%`)})` : ""}</span>`;
}

const runLabel = (run: ComparedRun) => `#${run.id}${run.label ? ` · ${run.label}` : ""} · ${new Date(run.startedAt).toLocaleString()}`;

const EXTRA_CSS = `
.worse{color:var(--bad);font-weight:600}.better{color:var(--ok);font-weight:600}.same{color:var(--muted)}
tr.row-worse>*{background-color:color-mix(in srgb,var(--bad) 7%,transparent)}tr.row-better>*{background-color:color-mix(in srgb,var(--ok) 7%,transparent)}
.stat small{display:block;color:var(--muted);font-size:11px}.counts{display:flex;gap:16px;margin:14px 0 10px}
`;

/** Standalone page comparing two runs; the baseline is the first run. */
export function comparisonHtml(comparison: Comparison, base: ComparedRun, current: ComparedRun, title: string): string {
  const { overall, counts, rows } = comparison;
  const showStage = rows.some((row) => row.stage);
  const metric = (label: string, b: number | null | undefined, c: number | null | undefined, change: Delta | null) =>
    `<div class="stat"><span>${label}</span><strong>${sec(b)} → ${sec(c)} s</strong><small>${delta(change)}</small></div>`;
  const durationDelta = base.durationMs != null && current.durationMs != null
    ? timingDelta(base.durationMs, current.durationMs) : null;
  const cards = [
    metric("Avg latency", overall.base?.avgMs, overall.current?.avgMs, overall.avg),
    metric("P95 latency", overall.base?.p95Ms, overall.current?.p95Ms, overall.p95),
    metric("Max latency", overall.base?.maxMs, overall.current?.maxMs, overall.max),
    metric("Run duration", base.durationMs, current.durationMs, durationDelta),
    `<div class="stat"><span>Failed calls</span><strong>${overall.base?.failed ?? "–"} → ${overall.current?.failed ?? "–"}</strong></div>`,
  ].join("");
  const body = rows.map((row) => `<tr class="row-${row.avg?.verdict ?? "same"}">${showStage ? `<td>${esc(row.stage)}</td>` : ""}<th scope="row" class="sticky" title="${esc(row.url)}"><span class="api">${esc(row.api)}</span><span class="badge">${esc(row.method)}</span></th><td class="num">${sec(row.base?.avgMs)}</td><td class="num">${sec(row.current?.avgMs)}</td><td class="num">${delta(row.avg)}</td><td class="num">${delta(row.p95)}</td><td class="num">${delta(row.max)}</td><td class="num">${row.base?.failed ?? "–"} → ${row.current?.failed ?? "–"}</td><td>${esc(comparisonResult(row))}</td></tr>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${REPORT_CSS}${EXTRA_CSS}</style></head><body>
<header><h1>${esc(title)}</h1><p>Baseline ${esc(runLabel(base))}</p><p>Current ${esc(runLabel(current))}</p><p>Times in seconds. Green: faster than the baseline; red: slower. Changes under ${SAME_PCT}% or ${SAME_MS} ms count as unchanged.</p></header>
<main><section class="card"><div class="cards">${cards}</div>
<div class="counts"><span class="worse">${counts.worse} slower</span><span class="better">${counts.better} faster</span><span class="same">${counts.same} unchanged</span><span>${counts.added} only in current</span><span>${counts.removed} only in baseline</span></div>
<div class="scroll"><table><thead><tr>${showStage ? "<th>Stage</th>" : ""}<th class="sticky">API</th><th class="num">Baseline avg</th><th class="num">Current avg</th><th class="num">Avg change</th><th class="num">P95 change</th><th class="num">Max change</th><th class="num">Failed</th><th>Result</th></tr></thead><tbody>${body}</tbody></table></div></section></main>
</body></html>`;
}
