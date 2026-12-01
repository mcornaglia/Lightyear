import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import {
  collections,
  execListItems,
  execLists,
  folders,
  projects,
  requestInstances,
  requests,
  type ExecList,
} from "@db/schema";
import { getDb } from "./queries/connection";
import { isSecretKey, parseProjectEnvironments, parseProjectVariables } from "../src/lib/projectVariables";
import { DEFAULT_REQUEST_TIMEOUT_MS } from "./requestTimeout";

export const LIST_BUNDLE_FORMAT = "lightyear.execution-list";

type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Plan = NonNullable<ExecList["plan"]>;
type Variable = { key: string; value: string; enabled: boolean };
type Environment = { name: string; color?: string; confirmSend?: boolean; variables: Variable[] };
type Request = typeof requests.$inferInsert;
type Instance = typeof requestInstances.$inferInsert;

export type BundleApi = {
  project: { name: string; variables: Variable[]; environments: Environment[] } | null;
  collection: string;
  folder: string | null;
  request: Pick<Request,
    "name" | "method" | "url" | "headers" | "body" | "bodyType" | "authType" | "authScope" | "timeoutMs" |
    "wsMatch" | "wsListenUrl" | "wsListenMessage" | "wsTokenInUrl" | "wsSignalR">;
  instances: Pick<Instance, "name" | "selectionSummary" | "url" | "body" | "bodyType">[];
};

/** Self-contained: APIs travel by definition, never by id, so another instance can rebuild them. */
export type ListBundle = {
  format: typeof LIST_BUNDLE_FORMAT;
  version: 1;
  exportedAt: string;
  list: { name: string; items: { api: number; instance: number | null }[]; plan: Plan | null };
  apis: BundleApi[];
};

const SENSITIVE_HEADERS = new Set(["authorization", "proxy-authorization", "cookie", "x-api-key"]);

function scrubHeaders(raw: string) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw || "[]");
  } catch {
    return "[]";
  }
  if (!Array.isArray(parsed)) return "[]";
  return JSON.stringify(parsed.map((header) =>
    header && typeof header.key === "string" && SENSITIVE_HEADERS.has(header.key.trim().toLowerCase())
      ? { ...header, value: "" }
      : header));
}

const blankSecrets = (variables: Variable[]) =>
  variables.map(({ key, value, enabled }) => ({ key, value: isSecretKey(key) ? "" : value, enabled }));

/** Credentials never leave the instance: a bearer/basic API falls back to the target's inherited auth. */
const portableAuth = (authType: Request["authType"]) =>
  authType === "bearer" || authType === "basic" ? "inherit" : authType;

export function exportListBundle(db: Db, listId: number): { bundle: ListBundle; skipped: number } {
  const list = db.select().from(execLists).where(eq(execLists.id, listId)).get();
  if (!list) throw new Error(`Execution list ${listId} not found`);
  const items = db.select().from(execListItems).where(eq(execListItems.listId, listId))
    .orderBy(asc(execListItems.position), asc(execListItems.id)).all();

  const requestIds = [...new Set(items.map((item) => item.requestId))];
  const requestRows = requestIds.length ? db.select().from(requests).where(inArray(requests.id, requestIds)).all() : [];
  const requestById = new Map(requestRows.map((row) => [row.id, row]));
  const instanceIds = [...new Set(items.flatMap((item) => (item.instanceId == null ? [] : [item.instanceId])))];
  const instanceRows = instanceIds.length ? db.select().from(requestInstances).where(inArray(requestInstances.id, instanceIds)).all() : [];
  const instanceById = new Map(instanceRows.map((row) => [row.id, row]));

  const collectionIds = [...new Set(requestRows.map((row) => row.collectionId))];
  const collectionRows = collectionIds.length ? db.select().from(collections).where(inArray(collections.id, collectionIds)).all() : [];
  const collectionById = new Map(collectionRows.map((row) => [row.id, row]));
  const folderIds = [...new Set(requestRows.flatMap((row) => (row.folderId == null ? [] : [row.folderId])))];
  const folderRows = folderIds.length ? db.select().from(folders).where(inArray(folders.id, folderIds)).all() : [];
  const folderById = new Map(folderRows.map((row) => [row.id, row]));
  const projectIds = [...new Set(collectionRows.flatMap((row) => (row.projectId == null ? [] : [row.projectId])))];
  const projectRows = projectIds.length ? db.select().from(projects).where(inArray(projects.id, projectIds)).all() : [];
  const projectById = new Map(projectRows.map((row) => [row.id, row]));

  const apis: BundleApi[] = [];
  const apiIndex = new Map<number, number>();
  const instanceIndex = new Map<string, number>();
  const bundleItems: ListBundle["list"]["items"] = [];
  const position = new Map<number, number>();

  for (const item of items) {
    const request = requestById.get(item.requestId);
    const collection = request && collectionById.get(request.collectionId);
    if (!request || !collection) continue;
    let api = apiIndex.get(request.id);
    if (api === undefined) {
      const project = collection.projectId == null ? undefined : projectById.get(collection.projectId);
      api = apis.length;
      apiIndex.set(request.id, api);
      apis.push({
        project: project ? {
          name: project.name,
          variables: blankSecrets(parseProjectVariables(project.variables)),
          environments: parseProjectEnvironments(project.environments)
            .map((env) => ({ ...env, auth: undefined, variables: blankSecrets(env.variables) })),
        } : null,
        collection: collection.name,
        folder: request.folderId == null ? null : (folderById.get(request.folderId)?.name ?? null),
        request: {
          name: request.name, method: request.method, url: request.url, headers: scrubHeaders(request.headers),
          body: request.body, bodyType: request.bodyType, authType: portableAuth(request.authType),
          authScope: request.authScope, timeoutMs: request.timeoutMs, wsMatch: request.wsMatch,
          wsListenUrl: request.wsListenUrl, wsListenMessage: request.wsListenMessage,
          wsTokenInUrl: request.wsTokenInUrl, wsSignalR: request.wsSignalR,
        },
        instances: [],
      });
    }
    let instance: number | null = null;
    const row = item.instanceId == null ? undefined : instanceById.get(item.instanceId);
    if (row) {
      const key = `${api}:${row.id}`;
      instance = instanceIndex.get(key) ?? null;
      if (instance === null) {
        instance = apis[api].instances.push({
          name: row.name, selectionSummary: row.selectionSummary, url: row.url, body: row.body, bodyType: row.bodyType,
        }) - 1;
        instanceIndex.set(key, instance);
      }
    }
    position.set(item.id, bundleItems.length);
    bundleItems.push({ api, instance });
  }

  const plan = list.plan && {
    ...list.plan,
    stages: list.plan.stages
      .map((stage) => ({ ...stage, itemIds: stage.itemIds.flatMap((id) => (position.has(id) ? [position.get(id)!] : [])) }))
      .filter((stage) => stage.itemIds.length > 0),
    ...(list.plan.run && { run: { ...list.plan.run, virtualUserIds: [] } }),
  };

  return {
    skipped: items.length - bundleItems.length,
    bundle: {
      format: LIST_BUNDLE_FORMAT, version: 1, exportedAt: new Date().toISOString(),
      list: { name: list.name, items: bundleItems, plan: plan && plan.stages.length ? plan : null },
      apis,
    },
  };
}

/** Reuses what the target already has (same project/collection/folder/API names), creates the rest. */
export function importListBundle(tx: Tx, bundle: ListBundle, existingNames: Set<string>) {
  const made = { projects: 0, collections: 0, requests: 0, instances: 0 };
  const projectIds = new Map<string, number>();
  const collectionIds = new Map<string, number>();
  const folderIds = new Map<string, number>();
  const requestIds: number[] = [];
  const instanceIds: number[][] = [];

  for (const api of bundle.apis) {
    let projectId: number | null = null;
    if (api.project) {
      const known = projectIds.get(api.project.name) ??
        tx.select({ id: projects.id }).from(projects).where(eq(projects.name, api.project.name)).get()?.id;
      if (known !== undefined) projectId = known;
      else {
        projectId = tx.insert(projects).values({
          name: api.project.name,
          variables: JSON.stringify(api.project.variables),
          environments: JSON.stringify(api.project.environments),
        }).returning({ id: projects.id }).get().id;
        made.projects++;
      }
      projectIds.set(api.project.name, projectId);
    }

    const collectionKey = `${projectId}\u0000${api.collection}`;
    let collectionId = collectionIds.get(collectionKey) ?? tx.select({ id: collections.id }).from(collections)
      .where(and(eq(collections.name, api.collection), projectId == null ? isNull(collections.projectId) : eq(collections.projectId, projectId)))
      .get()?.id;
    if (collectionId === undefined) {
      collectionId = tx.insert(collections).values({ name: api.collection, projectId })
        .returning({ id: collections.id }).get().id;
      made.collections++;
    }
    collectionIds.set(collectionKey, collectionId);

    let folderId: number | null = null;
    if (api.folder) {
      const folderKey = `${collectionId}\u0000${api.folder}`;
      folderId = folderIds.get(folderKey) ?? tx.select({ id: folders.id }).from(folders)
        .where(and(eq(folders.collectionId, collectionId), eq(folders.name, api.folder))).get()?.id ?? null;
      if (folderId === null) folderId = tx.insert(folders).values({ collectionId, name: api.folder })
        .returning({ id: folders.id }).get().id;
      folderIds.set(folderKey, folderId);
    }

    const { request } = api;
    let requestId = tx.select({ id: requests.id }).from(requests).where(and(
      eq(requests.collectionId, collectionId),
      folderId == null ? isNull(requests.folderId) : eq(requests.folderId, folderId),
      eq(requests.name, request.name), eq(requests.method, request.method ?? "GET"), eq(requests.url, request.url),
    )).get()?.id;
    if (requestId === undefined) {
      requestId = tx.insert(requests).values({
        ...request, collectionId, folderId, timeoutMs: request.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
      }).returning({ id: requests.id }).get().id;
      made.requests++;
    }
    requestIds.push(requestId);

    instanceIds.push(api.instances.map((instance) => {
      const found = tx.select({ id: requestInstances.id }).from(requestInstances)
        .where(and(eq(requestInstances.requestId, requestId), eq(requestInstances.name, instance.name))).get();
      if (found) return found.id;
      made.instances++;
      return tx.insert(requestInstances).values({ ...instance, requestId }).returning({ id: requestInstances.id }).get().id;
    }));
  }

  let name = bundle.list.name.trim() || "Imported list";
  for (let n = 1; existingNames.has(name.toLowerCase()); n++) {
    name = `${bundle.list.name.trim()} (imported${n > 1 ? ` ${n}` : ""})`;
  }
  const list = tx.insert(execLists).values({ name }).returning().get();
  const newItemIds = bundle.list.items.map((item, position) =>
    tx.insert(execListItems).values({
      listId: list.id,
      requestId: requestIds[item.api],
      instanceId: item.instance == null ? null : instanceIds[item.api][item.instance],
      position,
    }).returning({ id: execListItems.id }).get().id);

  if (!bundle.list.plan) return { list, made };
  const plan: Plan = {
    ...bundle.list.plan,
    stages: bundle.list.plan.stages.map((stage) => ({ ...stage, itemIds: stage.itemIds.map((position) => newItemIds[position]) })),
    ...(bundle.list.plan.run && { run: { ...bundle.list.plan.run, virtualUserIds: [] } }),
  };
  tx.update(execLists).set({ plan }).where(eq(execLists.id, list.id)).run();
  return { list: { ...list, plan }, made };
}
