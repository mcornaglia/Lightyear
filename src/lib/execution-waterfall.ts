import type { ReportResult } from "./execution-report";

const timestamp = (date: Date | string | null | undefined) => date == null ? NaN : new Date(date).getTime();

export function buildExecutionWaterfall(results: ReportResult[], runStartedAt?: Date | string | null) {
  const calls = results.flatMap((result) => {
    const recordedStart = timestamp(result.startedAt);
    const completion = timestamp(result.finishedAt ?? result.createdAt);
    const start = Number.isFinite(recordedStart) ? recordedStart : completion - result.latencyMs;
    if (!Number.isFinite(start) || !Number.isFinite(result.latencyMs) || result.latencyMs < 0) return [];
    return [{ ...result, start, durationMs: result.latencyMs, estimated: !Number.isFinite(recordedStart) }];
  }).sort((a, b) => a.start - b.start || a.id - b.id);
  const runStart = timestamp(runStartedAt);
  const origin = Number.isFinite(runStart) ? Math.min(runStart, calls[0]?.start ?? runStart) : calls[0]?.start ?? 0;
  let totalMs = 0;
  const bars = calls.map((call) => {
    const offsetMs = call.start - origin;
    totalMs = Math.max(totalMs, offsetMs + call.durationMs);
    return { ...call, offsetMs, stage: call.stageName ?? "",
      profile: call.userName ?? (call.userIndex == null ? "Unattributed" : `User ${call.userIndex}`) };
  });
  return { bars, totalMs, estimated: bars.some((bar) => bar.estimated), omitted: results.length - bars.length };
}

export function waterfallColor(status: number | null): string {
  if (status != null && status >= 200 && status < 300) return "16A34A";
  if (status != null && status >= 400 && status < 500) return "EA580C";
  if (status == null || status >= 500 && status < 600) return "DC2626";
  return "64748B";
}

/** Keep each call's timing intact while combining known user identities. */
export function groupWaterfallByUser(bars: ReturnType<typeof buildExecutionWaterfall>["bars"]) {
  const groups = new Map<string, { key: string; profile: string; userIndex: number | null;
    bars: typeof bars; durationMs: number }>();
  for (const bar of bars) {
    // Unattributed calls cannot be assumed to belong to the same user.
    const key = bar.userIndex == null ? `call:${bar.id}` : `user:${bar.userIndex}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, profile: bar.profile, userIndex: bar.userIndex, bars: [], durationMs: 0 };
      groups.set(key, group);
    }
    group.bars.push(bar);
    group.durationMs += bar.durationMs;
  }
  return [...groups.values()].sort((a, b) => (a.userIndex ?? Infinity) - (b.userIndex ?? Infinity));
}
