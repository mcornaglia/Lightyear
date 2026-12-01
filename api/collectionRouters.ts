import { z } from "zod";
import { createRouter, publicQuery } from "./middleware";
import { getDb } from "./queries/connection";
import {
  collections,
  httpMethods,
  folders,
  projects,
  requestInstances,
  requests,
  runResults,
} from "@db/schema";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { parseCollectionJson, parseProjectBundle, type FolderStep, type ParsedCollection } from "./importCollection";
import { adoptImportedFolders, treeNodes, type ImportedFolder } from "./tree";
import { pathOf } from "../shared/tree";
import { parseCurl } from "./parseCurl";
import { authConfigInput } from "./projectsRouter";
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  MAX_REQUEST_TIMEOUT_MS,
  MIN_REQUEST_TIMEOUT_MS,
} from "./requestTimeout";

/** The tree/v1 node a request placed in this collection/folder sits on (api/tree.ts). */
async function requestNodeId(collectionId: number, folderId: number | null | undefined) {
  const db = getDb();
  const folder = folderId == null ? undefined : await db.query.folders.findFirst({ where: eq(folders.id, folderId) });
  if (folder?.nodeId) return folder.nodeId;
  return (await db.query.collections.findFirst({ where: eq(collections.id, collectionId) }))?.nodeId ?? null;
}

/** Native-format export of a collection, or of just the topic/folder node `scopeNodeId` inside it. */
async function buildCollectionExport(col: typeof collections.$inferSelect, scopeNodeId?: string) {
  const db = getDb();
  const folderRows = await db
    .select()
    .from(folders)
    .where(eq(folders.collectionId, col.id))
    .orderBy(asc(folders.sortOrder), asc(folders.id));
  const folderById = new Map(folderRows.map((f) => [f.id, f]));
  const nodes = await treeNodes();
  const rootId = scopeNodeId ?? col.nodeId;
  const pathOfRequest = (r: { nodeId: string | null; folderId: number | null }) =>
    pathOf(nodes, r.nodeId ?? (r.folderId != null ? folderById.get(r.folderId)?.nodeId : null));
  // Topics/folders between the export root and the request, outermost first.
  const folderPathOf = (r: (typeof allRequests)[number]): FolderStep[] => {
    const path = pathOfRequest(r);
    const at = path.findIndex((node) => node.id === rootId);
    if (at >= 0) {
      return path
        .slice(at + 1)
        .filter((node) => node.type === "topic" || node.type === "folder")
        .map((node) => ({ name: node.name, type: node.type as FolderStep["type"] }));
    }
    const folder = r.folderId != null ? folderById.get(r.folderId) : undefined;
    return folder ? [{ name: folder.name, type: "folder" }] : [];
  };
  const allRequests = await db
    .select()
    .from(requests)
    .where(eq(requests.collectionId, col.id))
    .orderBy(asc(requests.sortOrder), asc(requests.id));
  const reqs = scopeNodeId
    ? allRequests.filter((r) => pathOfRequest(r).some((node) => node.id === scopeNodeId))
    : allRequests;
  return {
    name: (scopeNodeId && nodes.find((n) => n.id === scopeNodeId)?.name) || col.name,
    description: scopeNodeId ? undefined : (col.description ?? undefined),
    requests: reqs.map((r) => ({
      name: r.name,
      method: r.method,
      url: r.url,
      headers: JSON.parse(r.headers || "[]"),
      body: r.body,
      bodyType: r.bodyType,
      authType: r.authType,
      bearerToken: r.bearerToken,
      basicUsername: r.basicUsername,
      basicPassword: r.basicPassword,
      authScope: r.authScope,
      timeoutMs: r.timeoutMs,
      // Joined path for readers that only know a single folder name.
      folder: folderPathOf(r).map((step) => step.name).join(" / ") || null,
      folderPath: folderPathOf(r),
    })),
  };
}

export const collectionsRouter = createRouter({
  list: publicQuery.query(async () => {
    const db = getDb();
    return db
      .select()
      .from(collections)
      .orderBy(asc(collections.sortOrder), asc(collections.id));
  }),

  create: publicQuery
    .input(
      z.object({
        // Optional parent project; omit/null → collection is ungrouped.
        projectId: z.number().nullable().optional(),
        name: z.string().min(1).max(255),
      }),
    )
    .mutation(async ({ input }) => {
      const db = getDb();
      const [{ id }] = await db
        .insert(collections)
        .values({ projectId: input.projectId ?? null, name: input.name })
        .returning({ id: collections.id });
      return db.query.collections.findFirst({ where: eq(collections.id, id) });
    }),

  /** Move a collection into a project, or back to ungrouped (projectId: null). */
  setProject: publicQuery
    .input(z.object({ id: z.number(), projectId: z.number().nullable() }))
    .mutation(async ({ input }) => {
      await getDb()
        .update(collections)
        .set({ projectId: input.projectId })
        .where(eq(collections.id, input.id));
    }),

  rename: publicQuery
    .input(z.object({ id: z.number(), name: z.string().min(1).max(255) }))
    .mutation(async ({ input }) => {
      await getDb()
        .update(collections)
        .set({ name: input.name })
        .where(eq(collections.id, input.id));
    }),

  /**
   * Sets the collection-level auth config, inherited by folders and
   * requests inside unless they define their own.
   */
  setAuth: publicQuery
    .input(z.object({ id: z.number(), ...authConfigInput }))
    .mutation(async ({ input }) => {
      const { id, ...auth } = input;
      await getDb().update(collections).set(auth).where(eq(collections.id, id));
    }),

  delete: publicQuery
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      const db = getDb();
      await db.delete(requests).where(eq(requests.collectionId, input.id));
      await db.delete(folders).where(eq(folders.collectionId, input.id));
      await db.delete(collections).where(eq(collections.id, input.id));
    }),

  /**
   * Export a collection (with folders) as the native JSON format — can be
   * re-imported later via the import dialog.
   */
  export: publicQuery
    .input(z.object({ id: z.number() }))
    .query(async ({ input }) => {
      const col = await getDb().query.collections.findFirst({
        where: eq(collections.id, input.id),
      });
      if (!col) throw new Error(`Collection ${input.id} not found`);
      return buildCollectionExport(col);
    }),

  /**
   * Export any tree node: a collection/view, a topic or folder (as a collection named after it),
   * or a project (a bundle of its collections).
   */
  exportNode: publicQuery
    .input(z.object({ nodeId: z.string() }))
    .query(async ({ input }) => {
      const db = getDb();
      const nodes = await treeNodes();
      const node = nodes.find((n) => n.id === input.nodeId);
      if (!node) throw new Error("This item no longer exists");
      if (node.type === "project") {
        const project = await db.query.projects.findFirst({ where: eq(projects.nodeId, node.id) });
        if (!project) throw new Error("Project not found");
        const rows = await db
          .select()
          .from(collections)
          .where(eq(collections.projectId, project.id))
          .orderBy(asc(collections.sortOrder), asc(collections.id));
        const exported = await Promise.all(rows.map((row) => buildCollectionExport(row)));
        return {
          name: node.name,
          requestCount: exported.reduce((sum, c) => sum + c.requests.length, 0),
          file: { name: node.name, collections: exported },
        };
      }
      const owner = pathOf(nodes, node.id).reverse().find((n) => n.type === "collection" || n.type === "view");
      const col = owner ? await db.query.collections.findFirst({ where: eq(collections.nodeId, owner.id) }) : undefined;
      if (!owner || !col) throw new Error("Nothing to export here");
      const file = await buildCollectionExport(col, owner.id === node.id ? undefined : node.id);
      return { name: node.name, requestCount: file.requests.length, file };
    }),

  /** Import a collection from JSON (Postman v2.x or the native format). */
  importJson: publicQuery
    .input(
      z.object({
        json: z.string().min(2).max(5_000_000),
        // Optional parent project; omit/null → collection is ungrouped.
        projectId: z.number().nullable().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      const importParsed = async (parsed: ParsedCollection) => {
      const db = getDb();
      const [{ id: collectionId }] = await db
        .insert(collections)
        .values({
          name: parsed.name,
          projectId: input.projectId ?? null,
        })
        .returning({ id: collections.id });

      // One folder row per distinct path prefix, parents before children.
      const stepsOf = (r: (typeof parsed.requests)[number]): FolderStep[] =>
        r.folderPath?.length ? r.folderPath : r.folder ? [{ name: r.folder, type: "folder" }] : [];
      const pathKey = (steps: FolderStep[]) => JSON.stringify(steps.map((s) => [s.type, s.name]));
      const created = new Map<string, ImportedFolder>();
      for (const req of parsed.requests) {
        const steps = stepsOf(req);
        for (let depth = 1; depth <= steps.length; depth++) {
          const key = pathKey(steps.slice(0, depth));
          if (created.has(key)) continue;
          const { name, type } = steps[depth - 1];
          const [{ id: rowId }] = await db
            .insert(folders)
            .values({ collectionId, name, sortOrder: created.size })
            .returning({ id: folders.id });
          created.set(key, {
            key,
            parentKey: depth > 1 ? pathKey(steps.slice(0, depth - 1)) : null,
            type,
            name,
            rowId,
          });
        }
      }
      const nodeIdByKey = await adoptImportedFolders(collectionId, [...created.values()]);

      for (const [i, req] of parsed.requests.entries()) {
        const folderKey = pathKey(stepsOf(req));
        const folder = created.get(folderKey);
        await db.insert(requests).values({
          collectionId,
          folderId: folder?.rowId ?? null,
          nodeId: nodeIdByKey.get(folderKey),
          name: req.name,
          method: req.method,
          url: req.url,
          headers: JSON.stringify(req.headers),
          body: req.body,
          bodyType: req.bodyType,
          authType: req.authType,
          bearerToken: req.bearerToken,
          basicUsername: req.basicUsername,
          basicPassword: req.basicPassword,
          sortOrder: i,
          timeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
        });
      }
      return {
        collectionId,
        name: parsed.name,
        imported: parsed.requests.length,
        folders: created.size,
        warnings: parsed.warnings,
      };
      };

      // A project export carries several collections; anything else is a single one.
      const results = [];
      for (const parsed of parseProjectBundle(input.json) ?? [parseCollectionJson(input.json)]) {
        results.push(await importParsed(parsed));
      }
      return {
        collectionId: results[0].collectionId,
        name: results.length === 1 ? results[0].name : `${results.length} collections`,
        imported: results.reduce((sum, r) => sum + r.imported, 0),
        folders: results.reduce((sum, r) => sum + r.folders, 0),
        warnings: results.flatMap((r) => r.warnings),
      };
    }),
});

export const foldersRouter = createRouter({
  list: publicQuery.query(async () => {
    const db = getDb();
    return db
      .select()
      .from(folders)
      .orderBy(asc(folders.sortOrder), asc(folders.id));
  }),

  create: publicQuery
    .input(
      z.object({
        collectionId: z.number(),
        name: z.string().min(1).max(255),
      }),
    )
    .mutation(async ({ input }) => {
      const db = getDb();
      const [{ id }] = await db
        .insert(folders)
        .values({ collectionId: input.collectionId, name: input.name.trim() })
        .returning({ id: folders.id });
      return db.query.folders.findFirst({ where: eq(folders.id, id) });
    }),

  rename: publicQuery
    .input(z.object({ id: z.number(), name: z.string().min(1).max(255) }))
    .mutation(async ({ input }) => {
      await getDb()
        .update(folders)
        .set({ name: input.name.trim() })
        .where(eq(folders.id, input.id));
    }),

  /**
   * Sets the folder-level auth config, inherited by the requests inside
   * unless they define their own.
   */
  setAuth: publicQuery
    .input(z.object({ id: z.number(), ...authConfigInput }))
    .mutation(async ({ input }) => {
      const { id, ...auth } = input;
      await getDb().update(folders).set(auth).where(eq(folders.id, id));
    }),

  /** Deletes the folder; its requests move to the collection root. */
  delete: publicQuery
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      const db = getDb();
      await db
        .update(requests)
        .set({ folderId: null })
        .where(eq(requests.folderId, input.id));
      await db.delete(folders).where(eq(folders.id, input.id));
    }),

  /** Move a folder into another collection (drag & drop). */
  move: publicQuery
    .input(z.object({ id: z.number(), collectionId: z.number() }))
    .mutation(async ({ input }) => {
      await getDb()
        .update(folders)
        .set({ collectionId: input.collectionId })
        .where(eq(folders.id, input.id));
    }),
});

export const requestsRouter = createRouter({
  listAll: publicQuery.query(async () => {
    const db = getDb();
    const requestRows = await db
      .select()
      .from(requests)
      .orderBy(asc(requests.sortOrder), asc(requests.id));
    const latencyRows = await db
      .select({
        requestId: runResults.requestId,
        averageLatencyMs: sql<number>`avg(${runResults.latencyMs})`,
      })
      .from(runResults)
      .where(and(inArray(runResults.statusCode, [200, 101]), isNull(runResults.instanceId)))
      .groupBy(runResults.requestId);
    const averageLatencyByRequest = new Map(
      latencyRows.flatMap((row) =>
        row.requestId == null
          ? []
          : [[row.requestId, Number(row.averageLatencyMs)] as const],
      ),
    );

    return requestRows.map((request) => ({
      ...request,
      averageLatencyMs: averageLatencyByRequest.get(request.id) ?? null,
    }));
  }),

  listByCollection: publicQuery
    .input(z.object({ collectionId: z.number() }))
    .query(async ({ input }) => {
      const db = getDb();
      return db
        .select()
        .from(requests)
        .where(eq(requests.collectionId, input.collectionId))
        .orderBy(asc(requests.sortOrder), asc(requests.id));
    }),

  create: publicQuery
    .input(
      z.object({
        collectionId: z.number(),
        folderId: z.number().nullable().optional(),
        name: z.string().min(1).max(255),
        method: z.enum(httpMethods).default("GET"),
        url: z.string().default(""),
      }),
    )
    .mutation(async ({ input }) => {
      const db = getDb();
      const [{ id }] = await db
        .insert(requests)
        .values({
          collectionId: input.collectionId,
          folderId: input.folderId ?? null,
          nodeId: await requestNodeId(input.collectionId, input.folderId),
          name: input.name,
          method: input.method,
          url: input.url,
          timeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
        })
        .returning({ id: requests.id });
      return db.query.requests.findFirst({ where: eq(requests.id, id) });
    }),

  update: publicQuery
    .input(
      z.object({
        id: z.number(),
        folderId: z.number().nullable().optional(),
        name: z.string().min(1).max(255),
        method: z.enum(httpMethods),
        url: z.string().min(1),
        headers: z.string(), // JSON array of {key,value,enabled}
        body: z.string().nullable(),
        bodyType: z.enum(["none", "json", "text", "form", "multipart"]),
        authType: z.enum(["inherit", "none", "basic", "bearer", "entra", "session", "browser"]),
        bearerToken: z.string().nullable(),
        basicUsername: z.string().nullable(),
        basicPassword: z.string().nullable(),
        authScope: z.string().nullable(),
        timeoutMs: z
          .number()
          .int()
          .min(MIN_REQUEST_TIMEOUT_MS)
          .max(MAX_REQUEST_TIMEOUT_MS),
        wsMatch: z.string().nullable().optional(),
        wsListenUrl: z.string().nullable().optional(),
        wsListenMessage: z.string().nullable().optional(),
        wsTokenInUrl: z.boolean().optional(),
        wsSignalR: z.boolean().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      const { id, ...data } = input;
      const db = getDb();
      await db
        .update(requests)
        .set({ ...data, updatedAt: new Date() })
        .where(eq(requests.id, id));
      // Propagate renames into historical run results so the Metrics and
      // history views always show the current name of the API.
      await db
        .update(runResults)
        .set({ requestName: input.name })
        .where(
          and(eq(runResults.requestId, id), isNull(runResults.instanceId)),
        );
    }),

  rename: publicQuery
    .input(z.object({ id: z.number(), name: z.string().min(1).max(255) }))
    .mutation(async ({ input }) => {
      const db = getDb();
      await db
        .update(requests)
        .set({ name: input.name, updatedAt: new Date() })
        .where(eq(requests.id, input.id));
      await db
        .update(runResults)
        .set({ requestName: input.name })
        .where(
          and(eq(runResults.requestId, input.id), isNull(runResults.instanceId)),
        );
    }),

  delete: publicQuery
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      await getDb().delete(requests).where(eq(requests.id, input.id));
    }),

  /** Move a request into another collection / folder (drag & drop). */
  move: publicQuery
    .input(
      z.object({
        id: z.number(),
        collectionId: z.number(),
        folderId: z.number().nullable(),
      }),
    )
    .mutation(async ({ input }) => {
      await getDb()
        .update(requests)
        .set({
          collectionId: input.collectionId,
          folderId: input.folderId,
          nodeId: await requestNodeId(input.collectionId, input.folderId),
          updatedAt: new Date(),
        })
        .where(eq(requests.id, input.id));
    }),

  /** Parse a curl command and create a request in the given collection. */
  importCurl: publicQuery
    .input(
      z.object({
        curl: z.string().min(4).max(100_000),
        collectionId: z.number(),
        folderId: z.number().nullable().optional(),
        // Optional custom name; auto-generated from method + URL if empty.
        name: z.string().max(255).optional(),
      }),
    )
    .mutation(async ({ input }) => {
      const parsed = parseCurl(input.curl);
      const db = getDb();
      const [{ id }] = await db
        .insert(requests)
        .values({
          collectionId: input.collectionId,
          folderId: input.folderId ?? null,
          nodeId: await requestNodeId(input.collectionId, input.folderId),
          name: input.name?.trim() || parsed.name,
          method: parsed.method,
          url: parsed.url,
          headers: JSON.stringify(parsed.headers),
          body: parsed.body,
          bodyType: parsed.bodyType,
          authType: parsed.authType,
          bearerToken: parsed.bearerToken,
          timeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
        })
        .returning({ id: requests.id });
      const created = await db.query.requests.findFirst({
        where: eq(requests.id, id),
      });
      return { request: created, warnings: parsed.warnings };
    }),
});

export const requestInstancesRouter = createRouter({
  listAll: publicQuery.query(async () => {
    const db = getDb();
    const rows = await db
      .select()
      .from(requestInstances)
      .orderBy(asc(requestInstances.createdAt), asc(requestInstances.id));
    const latencyRows = await db
      .select({
        instanceId: runResults.instanceId,
        averageLatencyMs: sql<number>`avg(${runResults.latencyMs})`,
      })
      .from(runResults)
      .where(
        and(
          inArray(runResults.statusCode, [200, 101]),
          sql`${runResults.instanceId} is not null`,
        ),
      )
      .groupBy(runResults.instanceId);
    const averageLatencyByInstance = new Map(
      latencyRows.flatMap((row) =>
        row.instanceId == null
          ? []
          : [[row.instanceId, Number(row.averageLatencyMs)] as const],
      ),
    );
    return rows.map((instance) => ({
      ...instance,
      averageLatencyMs: averageLatencyByInstance.get(instance.id) ?? null,
    }));
  }),

  create: publicQuery
    .input(
      z.object({
        requestId: z.number(),
        name: z.string().min(1).max(255).optional(),
        body: z.string().max(1_000_000).optional(),
        selectionSummary: z.string().max(1_000_000).optional(),
      }),
    )
    .mutation(async ({ input }) => {
      const db = getDb();
      const mother = await db.query.requests.findFirst({
        where: eq(requests.id, input.requestId),
      });
      if (!mother) throw new Error("Mother request not found");
      if (input.body != null) {
        try {
          JSON.parse(input.body);
        } catch {
          throw new Error("Instance payload must be valid JSON");
        }
      }
      const [{ id }] = await db
        .insert(requestInstances)
        .values({
          requestId: mother.id,
          name: input.name?.trim() || `${mother.name} instance`,
          selectionSummary: input.selectionSummary ?? null,
          url: mother.url,
          body: input.body ?? mother.body,
          bodyType: mother.bodyType,
        })
        .returning({ id: requestInstances.id });
      return db.query.requestInstances.findFirst({
        where: eq(requestInstances.id, id),
      });
    }),

  /** Create several instances of a request at once, e.g. one per permuted payload field. */
  createMany: publicQuery
    .input(
      z.object({
        requestId: z.number(),
        instances: z
          .array(
            z.object({
              name: z.string().min(1).max(255),
              body: z.string().max(1_000_000),
              selectionSummary: z.string().max(1_000_000).optional(),
            }),
          )
          .min(1)
          .max(200),
      }),
    )
    .mutation(async ({ input }) => {
      const db = getDb();
      const mother = await db.query.requests.findFirst({
        where: eq(requests.id, input.requestId),
      });
      if (!mother) throw new Error("Mother request not found");
      for (const instance of input.instances) {
        try {
          JSON.parse(instance.body);
        } catch {
          throw new Error("Instance payload must be valid JSON");
        }
      }
      return db
        .insert(requestInstances)
        .values(
          input.instances.map((instance) => ({
            requestId: mother.id,
            name: instance.name.trim() || `${mother.name} instance`,
            selectionSummary: instance.selectionSummary ?? null,
            url: mother.url,
            body: instance.body,
            bodyType: mother.bodyType,
          })),
        )
        .returning({ id: requestInstances.id });
    }),

  /** Create an instance from the URL/body fields of a cURL command. */
  importCurl: publicQuery
    .input(
      z.object({
        requestId: z.number(),
        curl: z.string().min(4).max(100_000),
        name: z.string().max(255).optional(),
      }),
    )
    .mutation(async ({ input }) => {
      const parsed = parseCurl(input.curl);
      const db = getDb();
      const mother = await db.query.requests.findFirst({
        where: eq(requests.id, input.requestId),
      });
      if (!mother) throw new Error("Mother request not found");

      const warnings = [...parsed.warnings];
      if (parsed.method !== mother.method) {
        warnings.push(
          `The instance inherits ${mother.method} from its mother request; the cURL method ${parsed.method} was ignored.`,
        );
      }
      if (
        parsed.headers.length > 0 ||
        parsed.authType !== "inherit" ||
        parsed.bearerToken != null
      ) {
        warnings.push(
          "The instance inherits headers and authentication from its mother request; cURL headers and authentication were ignored.",
        );
      }

      const [{ id }] = await db
        .insert(requestInstances)
        .values({
          requestId: mother.id,
          name: input.name?.trim() || parsed.name,
          url: parsed.url,
          body: parsed.body,
          bodyType: parsed.bodyType,
        })
        .returning({ id: requestInstances.id });
      const instance = await db.query.requestInstances.findFirst({
        where: eq(requestInstances.id, id),
      });
      return { instance, warnings };
    }),

  rename: publicQuery
    .input(z.object({ id: z.number(), name: z.string().min(1).max(255) }))
    .mutation(async ({ input }) => {
      const db = getDb();
      await db
        .update(requestInstances)
        .set({ name: input.name, updatedAt: new Date() })
        .where(eq(requestInstances.id, input.id));
      await db
        .update(runResults)
        .set({ requestName: input.name })
        .where(eq(runResults.instanceId, input.id));
    }),

  update: publicQuery
    .input(
      z.object({
        id: z.number(),
        name: z.string().min(1).max(255),
        url: z.string().min(1),
        body: z.string().nullable(),
        bodyType: z.enum(["none", "json", "text", "form", "multipart"]),
      }),
    )
    .mutation(async ({ input }) => {
      const { id, ...data } = input;
      const db = getDb();
      await db
        .update(requestInstances)
        .set({ ...data, updatedAt: new Date() })
        .where(eq(requestInstances.id, id));
      await db
        .update(runResults)
        .set({ requestName: input.name })
        .where(eq(runResults.instanceId, id));
    }),

  delete: publicQuery
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      await getDb()
        .delete(requestInstances)
        .where(eq(requestInstances.id, input.id));
    }),
});
