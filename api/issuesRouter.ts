import { and, desc, eq, gte, isNull, ne, or } from "drizzle-orm";
import { z } from "zod";
import {
  collections,
  cosmomanObservations,
  folders,
  projects,
  requests,
  runResults,
} from "@db/schema";
import { getDb } from "./queries/connection";
import { createRouter, publicQuery } from "./middleware";

const winstonBase = () => (process.env.WINSTON_URL || "http://127.0.0.1:8002").replace(/\/$/, "");

async function winston<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${winstonBase()}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new Error("Winston is unavailable. Start the Project Z workspace and retry.");
  }
  const payload = (await response.json().catch(() => ({}))) as { detail?: string; error?: string };
  if (!response.ok) throw new Error(payload.detail || payload.error || "Winston rejected the issue.");
  return payload as T;
}

type WinstonIssue = {
  id: string;
  source_issue_id: string;
  summary: string;
  description: string;
  status: "received" | "jira_created" | "failed";
  jira_key: string | null;
  jira_url: string | null;
  error: string | null;
  created_at: string;
  context: Record<string, unknown>;
};

async function loadCandidates() {
  const db = getDb();
  const results = await db
    .select()
    .from(runResults)
    .where(
      or(
        and(gte(runResults.statusCode, 400), ne(runResults.statusCode, 401)),
        isNull(runResults.statusCode),
      ),
    )
    .orderBy(desc(runResults.createdAt))
    .limit(40);
  return Promise.all(
    results.map(async (result) => {
      const request =
        result.requestId == null
          ? undefined
          : await db.query.requests.findFirst({ where: eq(requests.id, result.requestId) });
      const collection = request
        ? await db.query.collections.findFirst({ where: eq(collections.id, request.collectionId) })
        : undefined;
      const folder =
        request?.folderId == null
          ? undefined
          : await db.query.folders.findFirst({ where: eq(folders.id, request.folderId) });
      const project =
        collection?.projectId == null
          ? undefined
          : await db.query.projects.findFirst({ where: eq(projects.id, collection.projectId) });
      return {
        ...result,
        projectName: project?.name || "Unassigned project",
        collectionName: collection?.name || "Collection-less",
        folderName: folder?.name || "Collection root",
      };
    }),
  );
}

export const issuesRouter = createRouter({
  candidates: publicQuery.query(loadCandidates),
});

// Project Z integration procedures (used when Lightyear runs hosted inside Project Z).
export const integrationsRouter = createRouter({
  candidates: publicQuery.query(loadCandidates),

  templateSamples: publicQuery
    .input(z.object({ projectId: z.number().int() }))
    .query(async ({ input }) => {
      const db = getDb();
      const rows = await db
        .select({ request: requests, collection: collections, folder: folders })
        .from(requests)
        .innerJoin(collections, eq(collections.id, requests.collectionId))
        .leftJoin(folders, eq(folders.id, requests.folderId))
        .where(eq(collections.projectId, input.projectId))
        .orderBy(desc(requests.updatedAt))
        .limit(5);
      return rows.map(({ request, collection, folder }) => ({
        ...request,
        collectionName: collection.name,
        folderName: folder?.name || "Collection root",
      }));
    }),

  source: publicQuery.query(async () => {
    try {
      return await winston<Record<string, unknown>>("/api/integrations/sources/lightyear");
    } catch {
      return winston<Record<string, unknown>>("/api/integrations/sources/cosmoman");
    }
  }),

  issues: publicQuery.query(async () => {
    const [lyRes, cmRes] = await Promise.allSettled([
      winston<{ issues: WinstonIssue[] }>("/api/integration/issues?source_app=lightyear"),
      winston<{ issues: WinstonIssue[] }>("/api/integration/issues?source_app=cosmoman"),
    ]);
    if (lyRes.status === "rejected" && cmRes.status === "rejected") {
      throw lyRes.reason;
    }
    const mergedById = new Map<string, WinstonIssue>();
    for (const res of [lyRes, cmRes]) {
      if (res.status === "fulfilled") {
        for (const issue of res.value.issues) mergedById.set(issue.id, issue);
      }
    }
    const sent = [...mergedById.values()].sort((a, b) =>
      String(b.created_at).localeCompare(String(a.created_at)),
    );

    const db = getDb();
    const stored = await db.select().from(cosmomanObservations);
    const liveIssueIds = new Set(sent.map((issue) => issue.id));
    const newlyResolved = stored.filter(
      (observation) =>
        observation.resolvedAt == null && !liveIssueIds.has(observation.winstonIssueId),
    );
    if (newlyResolved.length) {
      const resolvedAt = new Date();
      await Promise.all(
        newlyResolved.map((observation) =>
          db
            .update(cosmomanObservations)
            .set({ resolvedAt })
            .where(eq(cosmomanObservations.id, observation.id)),
        ),
      );
    }
    return {
      sent,
      resolved: stored
        .map((observation) => ({
          ...observation,
          resolvedAt:
            observation.resolvedAt ?? (liveIssueIds.has(observation.winstonIssueId) ? null : new Date()),
        }))
        .filter((observation) => observation.resolvedAt != null),
    };
  }),

  recordSent: publicQuery
    .input(
      z.object({
        resultId: z.number().int(),
        winstonIssueId: z.string().min(1),
        sourceIssueId: z.string().min(1),
        summary: z.string(),
        description: z.string(),
      }),
    )
    .mutation(async ({ input }) => {
      const values = {
        winstonIssueId: input.winstonIssueId,
        summary: input.summary,
        description: input.description,
        resolvedAt: null,
      };
      await getDb()
        .insert(cosmomanObservations)
        .values({ runResultId: input.resultId, sourceIssueId: input.sourceIssueId, ...values })
        .onConflictDoUpdate({
          target: cosmomanObservations.runResultId,
          set: { ...values, sentAt: new Date() },
        });
      return { ok: true };
    }),
});
