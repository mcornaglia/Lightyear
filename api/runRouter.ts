import { z } from "zod";
import { createRouter, publicQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { httpMethods, runResults, runs } from "@db/schema";
import { and, desc, eq } from "drizzle-orm";
import { requestAsCurl, runAdhoc, runCollection, runSingleRequest, stopRun, isRunActive } from "./runner";
import {
  MAX_REQUEST_TIMEOUT_MS,
  MIN_REQUEST_TIMEOUT_MS,
} from "./requestTimeout";
import { listActiveExecutions } from "./activeExecutions";

const sendInput = z.object({
  name: z.string().default("Untitled request"),
  method: z.enum(httpMethods),
  url: z.string().min(1),
  headers: z.string(),
  body: z.string().nullable(),
  bodyType: z.enum(["none", "json", "text", "form", "multipart"]),
  authType: z
    .enum(["inherit", "none", "basic", "bearer", "entra", "session", "browser"])
    .default("inherit"),
  bearerToken: z.string().nullable().default(null),
  basicUsername: z.string().nullable().default(null),
  basicPassword: z.string().nullable().default(null),
  authScope: z.string().nullable().default(null),
  timeoutMs: z
    .number()
    .int()
    .min(MIN_REQUEST_TIMEOUT_MS)
    .max(MAX_REQUEST_TIMEOUT_MS),
  requestId: z.number().optional(),
  instanceId: z.number().optional(),
  collectionId: z.number().optional(),
  folderId: z.number().nullable().optional(),
  wsMatch: z.string().nullable().optional(),
  wsListenUrl: z.string().nullable().optional(),
  wsListenMessage: z.string().nullable().optional(),
  wsTokenInUrl: z.boolean().optional(),
  wsSignalR: z.boolean().optional(),
  // Another project environment than the active one for this send (null: none).
  environment: z.string().nullable().optional(),
});

export const runsRouter = createRouter({
  /** Editor Send operations that are still waiting for their response. */
  active: publicQuery.query(() => listActiveExecutions()),

  /** Send an ad-hoc (possibly unsaved) request; the outcome is persisted. */
  send: publicQuery
    .input(sendInput)
    .mutation(({ input }) => runAdhoc(input)),

  /** The editor's request as a curl command, resolved like Send (includes credentials). */
  curl: publicQuery
    .input(sendInput.extend({ shell: z.enum(["bash", "cmd"]) }))
    .mutation(({ input: { shell, ...input } }) => requestAsCurl(input, shell)),

  runRequest: publicQuery
    .input(z.object({ id: z.number() }))
    .mutation(({ input }) => runSingleRequest(input.id, "manual")),

  /** Stop a running execution list: drop in-flight calls, skip the rest. */
  stop: publicQuery
    .input(z.object({ runId: z.number() }))
    .mutation(({ input }) => stopRun(input.runId)),

  runCollection: publicQuery
    .input(z.object({ id: z.number() }))
    .mutation(({ input }) => runCollection(input.id, "manual")),

  list: publicQuery
    .input(
      z.object({
        limit: z.number().int().min(1).max(100).default(30),
        execListId: z.number().optional(),
        scheduleId: z.number().optional(),
      }),
    )
    .query(async ({ input }) => {
      const db = getDb();
      const base = db.select().from(runs).$dynamic();
      const filters = [
        input.execListId != null ? eq(runs.execListId, input.execListId) : null,
        input.scheduleId != null ? eq(runs.scheduleId, input.scheduleId) : null,
      ].filter((filter): filter is NonNullable<typeof filter> => filter != null);
      const rows = await (filters.length > 0 ? base.where(and(...filters)) : base)
        .orderBy(desc(runs.startedAt))
        .limit(input.limit);
      return rows;
    }),

  results: publicQuery
    .input(z.object({ runId: z.number() }))
    .query(async ({ input }) => {
      return getDb()
        .select()
        .from(runResults)
        .where(eq(runResults.runId, input.runId))
        .orderBy(runResults.id);
    }),

  /**
   * Live progress of a run: planned vs completed calls, ok/failed so far,
   * overall percentage, and the per-call results finished up to now.
   */
  progress: publicQuery
    .input(z.object({ runId: z.number() }))
    .query(async ({ input }) => {
      const db = getDb();
      const run = await db.query.runs.findFirst({
        where: eq(runs.id, input.runId),
      });
      if (!run) throw new Error(`Run ${input.runId} not found`);
      const results = await db
        .select()
        .from(runResults)
        .where(eq(runResults.runId, input.runId))
        .orderBy(runResults.id);
      const completed = results.length;
      const planned = run.plannedTotal ?? (run.finishedAt ? run.total : null);
      const ok = results.filter(
        (r) => r.statusCode != null && r.statusCode < 400,
      ).length;
      const failed = completed - ok;
      return {
        run,
        results,
        completed,
        planned,
        ok,
        failed,
        finished: run.finishedAt != null,
        percent:
          planned && planned > 0
            ? Math.min(100, Math.round((completed / planned) * 100))
            : null,
      };
    }),

  /** Full recap of a finished (or running) execution: run + all results. */
  get: publicQuery
    .input(z.object({ runId: z.number() }))
    .query(async ({ input }) => {
      const db = getDb();
      const run = await db.query.runs.findFirst({
        where: eq(runs.id, input.runId),
      });
      if (!run) throw new Error(`Run ${input.runId} not found`);
      const results = await db
        .select()
        .from(runResults)
        .where(eq(runResults.runId, input.runId))
        .orderBy(runResults.id);
      return { run, results };
    }),

  /** Name a run in the history; an empty label clears it. */
  rename: publicQuery
    .input(z.object({ runId: z.number(), label: z.string().trim().max(120) }))
    .mutation(async ({ input }) => {
      const updated = await getDb()
        .update(runs)
        .set({ label: input.label || null })
        .where(eq(runs.id, input.runId))
        .returning({ id: runs.id });
      if (updated.length === 0) throw new Error(`Run ${input.runId} not found`);
      return { runId: input.runId };
    }),

  /** Remove a run and all of its call results from the history. */
  delete: publicQuery
    .input(z.object({ runId: z.number() }))
    .mutation(async ({ input }) => {
      if (isRunActive(input.runId)) throw new Error("This run is still in progress. Stop it before deleting it.");
      const db = getDb();
      const deleted = db.transaction((tx) => {
        tx.delete(runResults).where(eq(runResults.runId, input.runId)).run();
        return tx.delete(runs).where(eq(runs.id, input.runId)).returning({ id: runs.id }).all();
      });
      if (deleted.length === 0) throw new Error(`Run ${input.runId} not found`);
      return { runId: input.runId };
    }),
});
