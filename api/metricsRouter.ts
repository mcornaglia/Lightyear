import { z } from "zod";
import { createRouter, publicQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { runResults } from "@db/schema";
import { desc, eq, and, gte, isNull } from "drizzle-orm";

type Row = typeof runResults.$inferSelect;

function parseHeaderRecord(raw: string | null): Record<string, string> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return null;
    return Object.fromEntries(
      Object.entries(parsed).map(([key, value]) => [key, String(value)]),
    );
  } catch {
    return null;
  }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.ceil((p / 100) * sorted.length) - 1,
  );
  return sorted[Math.max(0, idx)];
}

function latencyStats(rows: Row[]) {
  // Duration metrics describe successful API work only. A non-200 response
  // can include retries, error rendering, or gateway failure time, which
  // would otherwise distort the API's normal response-time baseline. 101 is a
  // WebSocket request whose awaited reply arrived.
  const latencies = rows
    .filter((r) => r.statusCode === 200 || r.statusCode === 101)
    .map((r) => r.latencyMs)
    .sort((a, b) => a - b);
  const total = latencies.reduce((a, b) => a + b, 0);
  return {
    successfulLatencySamples: latencies.length,
    avgMs: latencies.length ? Math.round(total / latencies.length) : 0,
    minMs: latencies[0] ?? 0,
    maxMs: latencies[latencies.length - 1] ?? 0,
    p50Ms: percentile(latencies, 50),
    p95Ms: percentile(latencies, 95),
  };
}

export const metricsRouter = createRouter({
  /**
   * Aggregated metrics over a sliding time window (default 24h):
   * latency stats, status-class distribution, exact status-code counts,
   * per-request breakdown and a latency time series for charting.
   */
  overview: publicQuery
    .input(
      z
        .object({
          hours: z
            .number()
            .min(1)
            .max(24 * 30)
            .default(24),
          // Restrict all metrics to a single saved request.
          requestId: z.number().optional(),
          // Restrict to one child instance of that request.
          instanceId: z.number().optional(),
        })
        .optional(),
    )
    .query(async ({ input }) => {
      const hours = input?.hours ?? 24;
      const requestId = input?.requestId;
      const instanceId = input?.instanceId;
      const since = new Date(Date.now() - hours * 3600 * 1000);
      const db = getDb();
      const conditions = [gte(runResults.createdAt, since)];
      if (requestId != null) {
        conditions.push(eq(runResults.requestId, requestId));
        conditions.push(
          instanceId == null
            ? isNull(runResults.instanceId)
            : eq(runResults.instanceId, instanceId),
        );
      } else if (instanceId != null) {
        conditions.push(eq(runResults.instanceId, instanceId));
      }
      const rows = await db
        .select()
        .from(runResults)
        .where(and(...conditions))
        .orderBy(desc(runResults.createdAt))
        .limit(10000);

      const classes = { s2xx: 0, s3xx: 0, s4xx: 0, s5xx: 0, networkError: 0 };
      const byCode = new Map<number, number>();
      for (const r of rows) {
        if (r.statusCode == null) {
          classes.networkError++;
        } else {
          byCode.set(r.statusCode, (byCode.get(r.statusCode) ?? 0) + 1);
          if (r.statusCode < 300) classes.s2xx++;
          else if (r.statusCode < 400) classes.s3xx++;
          else if (r.statusCode < 500) classes.s4xx++;
          else classes.s5xx++;
        }
      }

      const perRequestMap = new Map<
        string,
        {
          requestId: number | null;
          instanceId: number | null;
          requestName: string;
          rows: Row[];
        }
      >();
      for (const r of rows) {
        const key = `${r.requestId ?? "adhoc"}:${r.instanceId ?? "mother"}:${r.requestName}`;
        const entry = perRequestMap.get(key) ?? {
          requestId: r.requestId,
          instanceId: r.instanceId,
          requestName: r.requestName,
          rows: [],
        };
        entry.rows.push(r);
        perRequestMap.set(key, entry);
      }

      const perRequest = [...perRequestMap.values()]
        .map((e) => {
          const stats = latencyStats(e.rows);
          const failures = e.rows.filter(
            (r) => r.statusCode == null || r.statusCode >= 400,
          ).length;
          const last = e.rows[0];
          return {
            requestId: e.requestId,
            instanceId: e.instanceId,
            requestName: e.requestName,
            count: e.rows.length,
            ...stats,
            failureRate:
              e.rows.length > 0
                ? Math.round((failures / e.rows.length) * 1000) / 10
                : 0,
            lastStatus: last?.statusCode ?? null,
            lastRunAt: last?.createdAt ?? null,
          };
        })
        .sort((a, b) => b.count - a.count)
        .slice(0, 50);

      // Time series for the latency chart (oldest → newest, capped).
      const series = rows
        .slice(0, 300)
        .reverse()
        .map((r) => ({
          t: r.createdAt,
          latencyMs: r.latencyMs,
          statusCode: r.statusCode,
          requestName: r.requestName,
          responseSize: r.responseSize,
        }));

      // Fixed-width time buckets over the whole window (not capped like the
      // series) for the volume and error-rate charts.
      const BUCKET_COUNT = 48;
      const bucketMs = (hours * 3600 * 1000) / BUCKET_COUNT;
      const sinceMs = since.getTime();
      const buckets = Array.from({ length: BUCKET_COUNT }, (_, i) => ({
        t: new Date(sinceMs + i * bucketMs),
        count: 0,
        errors: 0,
      }));
      for (const r of rows) {
        const idx = Math.min(
          BUCKET_COUNT - 1,
          Math.max(0, Math.floor((r.createdAt.getTime() - sinceMs) / bucketMs)),
        );
        buckets[idx].count++;
        if (r.statusCode == null || r.statusCode >= 400) buckets[idx].errors++;
      }

      return {
        windowHours: hours,
        totalCalls: rows.length,
        ...latencyStats(rows),
        statusClasses: classes,
        statusCodes: [...byCode.entries()]
          .map(([code, count]) => ({ code, count }))
          .sort((a, b) => b.count - a.count),
        perRequest,
        series,
        buckets,
      };
    }),

  /**
   * Per-request dashboard: KPIs computed over all of a request's recorded
   * runs (optionally a sliding window) plus a capped list of the most recent
   * runs for the history table.
   */
  forRequest: publicQuery
    .input(
      z.object({
        requestId: z.number(),
        instanceId: z.number().optional(),
        // Omit (or pass null) for all-time KPIs.
        hours: z
          .number()
          .int()
          .min(1)
          .max(24 * 365 * 10)
          .optional(),
        historyLimit: z.number().int().min(1).max(500).default(100),
      }),
    )
    .query(async ({ input }) => {
      const db = getDb();
      const conditions = [eq(runResults.requestId, input.requestId)];
      conditions.push(
        input.instanceId == null
          ? isNull(runResults.instanceId)
          : eq(runResults.instanceId, input.instanceId),
      );
      if (input.hours != null) {
        conditions.push(
          gte(
            runResults.createdAt,
            new Date(Date.now() - input.hours * 3600 * 1000),
          ),
        );
      }
      const rows = await db
        .select()
        .from(runResults)
        .where(and(...conditions));

      const classes = { s2xx: 0, s3xx: 0, s4xx: 0, s5xx: 0, networkError: 0 };
      const byCode = new Map<number, number>();
      let okCalls = 0;
      let failCalls = 0;
      for (const r of rows) {
        if (r.statusCode == null) {
          classes.networkError++;
          failCalls++;
        } else {
          byCode.set(r.statusCode, (byCode.get(r.statusCode) ?? 0) + 1);
          if (r.statusCode < 400) okCalls++;
          else failCalls++;
          if (r.statusCode < 300) classes.s2xx++;
          else if (r.statusCode < 400) classes.s3xx++;
          else if (r.statusCode < 500) classes.s4xx++;
          else classes.s5xx++;
        }
      }

      const history = [...rows]
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, input.historyLimit)
        .map((r) => ({
          id: r.id,
          createdAt: r.createdAt,
          method: r.method,
          url: r.url,
          requestBody: r.requestBody,
          statusCode: r.statusCode,
          latencyMs: r.latencyMs,
          responseSize: r.responseSize,
          error: r.error,
          requestHeaders: parseHeaderRecord(r.requestHeaders),
          responseSnippet: r.responseSnippet,
          responseHeaders: parseHeaderRecord(r.responseHeaders),
        }));

      const newest = [...rows].sort(
        (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
      )[0];

      const stat = latencyStats(rows);
      return {
        requestId: input.requestId,
        instanceId: input.instanceId ?? null,
        windowHours: input.hours ?? null,
        totalCalls: rows.length,
        okCalls,
        failCalls,
        successRatePct:
          rows.length > 0 ? Math.round((okCalls / rows.length) * 1000) / 10 : 0,
        latency: stat,
        statusClasses: classes,
        statusCodes: [...byCode.entries()]
          .map(([code, count]) => ({ code, count }))
          .sort((a, b) => b.count - a.count),
        lastRunAt: newest?.createdAt ?? null,
        lastStatus: newest?.statusCode ?? null,
        lastLatencyMs: newest?.latencyMs ?? null,
        history,
      };
    }),
});
