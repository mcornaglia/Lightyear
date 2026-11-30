import { sql } from "drizzle-orm";
import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";

// ---------------------------------------------------------------------------
// Auth / identity (Entra SSO is optional; the app also works in local mode)
// ---------------------------------------------------------------------------

export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  email: text("email"),
  name: text("name"),
  entraOid: text("entraOid").unique(),
  createdAt: integer("createdAt", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  lastLoginAt: integer("lastLoginAt", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const sessions = sqliteTable("sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  token: text("token").notNull().unique(),
  userId: integer("userId").notNull(),
  expiresAt: integer("expiresAt", { mode: "timestamp_ms" }).notNull(),
  createdAt: integer("createdAt", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Single-row configuration for Microsoft Entra ID (OIDC) sign-in.
export const entraConfig = sqliteTable("entra_config", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  tenantId: text("tenantId").notNull().default(""),
  clientId: text("clientId").notNull().default(""),
  clientSecret: text("clientSecret").notNull().default(""),
  // Default OAuth2 scope used when acquiring API tokens via client credentials,
  // e.g. "api://my-api/.default"
  defaultScope: text("defaultScope").notNull().default(""),
  // Delegated (interactive sign-in) token material for public-client/PKCE mode
  // when no client secret is configured. Rolling refresh token.
  refreshToken: text("refreshToken").notNull().default(""),
  delegatedUpn: text("delegatedUpn").notNull().default(""),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
  updatedAt: integer("updatedAt", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Single-row TLS policy for outgoing API requests. Disabling validation or
// trusting a custom CA lets requests reach HTTPS endpoints with self-signed
// or privately-issued certificates.
export const tlsConfig = sqliteTable("tls_config", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  // When false, server certificates are not verified (allows self-signed).
  validateCertificates: integer("validateCertificates", { mode: "boolean" })
    .notNull()
    .default(true),
  // Optional PEM-encoded CA certificate(s) trusted in addition to system CAs.
  caCert: text("caCert").notNull().default(""),
  updatedAt: integer("updatedAt", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// ---------------------------------------------------------------------------
// Projects (optional top-level grouping above collections)
// ---------------------------------------------------------------------------

// Auth types available on every level of the hierarchy. "inherit" means
// "use the closest ancestor with a concrete auth config" (on projects it
// behaves like "none").
export const authTypes = [
  "inherit",
  "none",
  "basic",
  "bearer",
  "entra",
  // Signs in once (config JSON in authScope) and sends the cookies it sets.
  "session",
  // Signs in once in a browser window (site URL in authScope) and sends the cookies it captured.
  "browser",
] as const;

export const projects = sqliteTable("projects", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
    // tree/v1 node this row is bound to (see api/tree.ts).
    nodeId: text("nodeId"),
  description: text("description"),
  sortOrder: integer("sortOrder").notNull().default(0),
  // Project-level auth, inherited by collections/folders/requests below.
  authType: text("authType", { enum: authTypes }).notNull().default("inherit"),
  bearerToken: text("bearerToken"),
  basicUsername: text("basicUsername"),
  basicPassword: text("basicPassword"),
  // Scope override for authType="entra"; falls back to entraConfig.defaultScope
  authScope: text("authScope"),
  // JSON array of { key, value, enabled }. Values are substituted into every
  // request field at execution time via {{variableName}} placeholders.
  variables: text("variables").notNull().default("[]"),
  // JSON array of { name, variables: [{ key, value, enabled }] }. The active
  // one's enabled variables override the project variables of the same name.
  environments: text("environments").notNull().default("[]"),
  activeEnvironment: text("activeEnvironment"),
  createdAt: integer("createdAt", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Reusable identities used to simulate distinct callers in execution lists.
// They belong to a project so credentials never bleed into another API domain.
export const virtualUserAuthTypes = ["none", "basic", "bearer"] as const;
export const virtualUsers = sqliteTable(
  "virtual_users",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: integer("projectId")
      .notNull()
      .references(() => projects.id),
    name: text("name").notNull(),
    authType: text("authType", { enum: virtualUserAuthTypes })
      .notNull()
      .default("none"),
    bearerToken: text("bearerToken"),
    basicUsername: text("basicUsername"),
    basicPassword: text("basicPassword"),
    createdAt: integer("createdAt", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    projectIdx: index("virtual_users_project_idx").on(table.projectId),
  }),
);

// ---------------------------------------------------------------------------
// API collections & requests
// ---------------------------------------------------------------------------

export const collections = sqliteTable(
  "collections",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    // Optional parent project; null collections show up as "ungrouped".
    projectId: integer("projectId").references(() => projects.id),
    name: text("name").notNull(),
    // tree/v1 node this row is bound to (see api/tree.ts).
    nodeId: text("nodeId"),
    description: text("description"),
    sortOrder: integer("sortOrder").notNull().default(0),
    // Collection-level auth, inherited by folders/requests below unless they
    // override it.
    authType: text("authType", { enum: authTypes })
      .notNull()
      .default("inherit"),
    bearerToken: text("bearerToken"),
    basicUsername: text("basicUsername"),
    basicPassword: text("basicPassword"),
    authScope: text("authScope"),
    createdAt: integer("createdAt", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    projectIdx: index("collections_project_idx").on(table.projectId),
  }),
);

// Folders group requests inside a collection (single level).
export const folders = sqliteTable(
  "folders",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    collectionId: integer("collectionId").notNull(),
    name: text("name").notNull(),
    // tree/v1 node this row is bound to (see api/tree.ts).
    nodeId: text("nodeId"),
    sortOrder: integer("sortOrder").notNull().default(0),
    // Folder-level auth, inherited by the requests inside unless they
    // override it.
    authType: text("authType", { enum: authTypes })
      .notNull()
      .default("inherit"),
    bearerToken: text("bearerToken"),
    basicUsername: text("basicUsername"),
    basicPassword: text("basicPassword"),
    authScope: text("authScope"),
    createdAt: integer("createdAt", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    collectionIdx: index("folders_collection_idx").on(table.collectionId),
  }),
);

export const httpMethods = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
  // A WebSocket request: connect, send the body as one message, time the reply (api/websocketExchange.ts).
  "WS",
] as const;

export const requests = sqliteTable(
  "requests",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    collectionId: integer("collectionId").notNull(),
    // Optional folder inside the collection
    folderId: integer("folderId"),
    name: text("name").notNull(),
    // tree/v1 node this row is bound to (see api/tree.ts).
    nodeId: text("nodeId"),
    method: text("method", { enum: httpMethods }).notNull().default("GET"),
    url: text("url").notNull(),
    // JSON array of { key, value, enabled }
    headers: text("headers").notNull().default("[]"),
    body: text("body"),
    bodyType: text("bodyType", {
      enum: ["none", "json", "text", "form", "multipart"],
    })
      .notNull()
      .default("none"),
    // How the request authenticates against its target API:
    // "inherit" (use the closest ancestor's config — the default) |
    // "none" | "basic" (username/password) | "bearer" (static token) |
    // "entra" (client-credentials token fetched from the configured Entra
    // tenant, cached until expiry)
    authType: text("authType", { enum: authTypes })
      .notNull()
      .default("inherit"),
    bearerToken: text("bearerToken"),
    basicUsername: text("basicUsername"),
    basicPassword: text("basicPassword"),
    // Scope override for authType="entra"; falls back to entraConfig.defaultScope
    authScope: text("authScope"),
    // 0 means no Lightyear-imposed timeout; positive values are milliseconds.
    timeoutMs: integer("timeoutMs").notNull().default(0),
    // The socket message to wait for must contain this text. WS: the reply (null/empty: the first message).
    // HTTP with wsListenUrl: the message the call makes the server push (null/empty: every message until the timeout).
    wsMatch: text("wsMatch"),
    // HTTP only: connect to this socket before sending, then wait for wsMatch (null/empty: no socket).
    wsListenUrl: text("wsListenUrl"),
    // HTTP only: sent on the socket once it opens, before the HTTP call (e.g. a subscribe message).
    wsListenMessage: text("wsListenMessage"),
    // Also send the bearer token (own or inherited) in the socket URL as ?access_token=, the way SignalR expects it.
    wsTokenInUrl: integer("wsTokenInUrl", { mode: "boolean" }).notNull().default(false),
    // SignalR: POST <socket URL>/negotiate before connecting and add the connection id it returns as ?id=.
    wsSignalR: integer("wsSignalR", { mode: "boolean" }).notNull().default(false),
    sortOrder: integer("sortOrder").notNull().default(0),
    createdAt: integer("createdAt", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer("updatedAt", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    collectionIdx: index("requests_collection_idx").on(table.collectionId),
  }),
);

/**
 * Reusable variants of a saved request. Instances deliberately store only
 * the fields that may diverge; execution resolves every other field from the
 * mother request so later auth/header/timeout changes stay in sync.
 */
export const requestInstances = sqliteTable(
  "request_instances",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    requestId: integer("requestId")
      .notNull()
      .references(() => requests.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    selectionSummary: text("selectionSummary"),
    url: text("url").notNull(),
    body: text("body"),
    bodyType: text("bodyType", {
      enum: ["none", "json", "text", "form", "multipart"],
    })
      .notNull()
      .default("none"),
    createdAt: integer("createdAt", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer("updatedAt", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    requestIdx: index("request_instances_request_idx").on(table.requestId),
  }),
);

// ---------------------------------------------------------------------------
// Scheduling (automatic sending)
// ---------------------------------------------------------------------------

export const schedules = sqliteTable("schedules", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  targetType: text("targetType", {
    enum: ["collection", "request", "execList"],
  })
    .notNull()
    .default("collection"),
  targetId: integer("targetId").notNull(),
  intervalSec: integer("intervalSec").notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  lastRunAt: integer("lastRunAt", { mode: "timestamp_ms" }),
  nextRunAt: integer("nextRunAt", { mode: "timestamp_ms" }),
  createdAt: integer("createdAt", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// ---------------------------------------------------------------------------
// Run history & metrics
// ---------------------------------------------------------------------------

export const runs = sqliteTable(
  "runs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    triggerType: text("triggerType", {
      enum: ["manual", "schedule", "sequence", "list"],
    })
      .notNull()
      .default("manual"),
    collectionId: integer("collectionId"),
    collectionName: text("collectionName"),
    scheduleId: integer("scheduleId"),
    // Set for execution-list runs
    execListId: integer("execListId"),
    // User-chosen name or note shown in the execution history
    label: text("label"),
    // Total number of calls planned for this run (for live progress)
    plannedTotal: integer("plannedTotal"),
    testType: text("testType", { enum: ["ramp", "concurrent", "sequential"] }),
    userCount: integer("userCount"),
    rounds: integer("rounds"),
    rampDelayMs: integer("rampDelayMs"),
    startedAt: integer("startedAt", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    finishedAt: integer("finishedAt", { mode: "timestamp_ms" }),
    total: integer("total").notNull().default(0),
    okCount: integer("okCount").notNull().default(0),
    failCount: integer("failCount").notNull().default(0),
    errorCount: integer("errorCount").notNull().default(0),
  },
  (table) => ({
    startedIdx: index("runs_started_idx").on(table.startedAt),
  }),
);

export const runResults = sqliteTable(
  "run_results",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    runId: integer("runId").notNull(),
    requestId: integer("requestId"),
    // Null for the mother request; populated when a saved instance ran.
    instanceId: integer("instanceId"),
    execListItemId: integer("execListItemId"),
    userIndex: integer("userIndex"),
    userName: text("userName"),
    executionNumber: integer("executionNumber"),
    stageName: text("stageName"),
    requestName: text("requestName").notNull(),
    method: text("method").notNull(),
    url: text("url").notNull(),
    statusCode: integer("statusCode"),
    latencyMs: integer("latencyMs").notNull(),
    startedAt: integer("startedAt", { mode: "timestamp_ms" }),
    finishedAt: integer("finishedAt", { mode: "timestamp_ms" }),
    responseSize: integer("responseSize").notNull().default(0),
    error: text("error"),
    // JSON object of the headers that were sent. Sensitive values are redacted
    // before persistence so a run can be diagnosed without becoming a secret store.
    requestHeaders: text("requestHeaders"),
    // The interpolated payload sent for this call (multipart is stored as a preview).
    requestBody: text("requestBody"),
    responseSnippet: text("responseSnippet"),
    // JSON object of response headers
    responseHeaders: text("responseHeaders"),
    createdAt: integer("createdAt", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    runIdx: index("run_results_run_idx").on(table.runId),
    requestIdx: index("run_results_request_idx").on(table.requestId),
    instanceIdx: index("run_results_instance_idx").on(table.instanceId),
    createdIdx: index("run_results_created_idx").on(table.createdAt),
  }),
);

// Local relay ledger. Winston remains the source of truth for open issues,
// while this record lets Cosmoman retain a resolved observation after Winston
// deletes its corresponding issue.
export const cosmomanObservations = sqliteTable(
  "cosmoman_observations",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    runResultId: integer("runResultId").notNull().unique(),
    winstonIssueId: text("winstonIssueId").notNull(),
    sourceIssueId: text("sourceIssueId").notNull(),
    summary: text("summary").notNull(),
    description: text("description").notNull().default(""),
    sentAt: integer("sentAt", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    resolvedAt: integer("resolvedAt", { mode: "timestamp_ms" }),
  },
  (table) => ({
    winstonIssueIdx: index("cosmoman_observations_winston_issue_idx").on(
      table.winstonIssueId,
    ),
  }),
);

// ---------------------------------------------------------------------------
// Execution lists (named sets of APIs that can be played together,
// optionally by N parallel "chaos" users)
// ---------------------------------------------------------------------------

export const execLists = sqliteTable("exec_lists", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  // Execution schema: ordered stages of list item ids. Null = all items in order.
  plan: text("plan", { mode: "json" }).$type<{
    stages: { itemIds: number[]; mode: "parallel" | "sequential"; repeat: number; name?: string;
      users?: number; rounds?: number; testType?: "ramp" | "concurrent" | "sequential"; rampDelayMs?: number }[];
    run?: { users: number; rounds: number; testType: "ramp" | "concurrent" | "sequential"; rampDelayMs: number; virtualUserIds: number[] };
  }>(),
  createdAt: integer("createdAt", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const execListItems = sqliteTable(
  "exec_list_items",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    listId: integer("listId").notNull(),
    requestId: integer("requestId").notNull(),
    // When present, execute this saved variant using its parent request's
    // method, headers, auth, and timeout.
    instanceId: integer("instanceId"),
    position: integer("position").notNull().default(0),
  },
  (table) => ({
    listIdx: index("exec_list_items_list_idx").on(table.listId),
  }),
);

export type Collection = typeof collections.$inferSelect;
export type Project = typeof projects.$inferSelect;
export type VirtualUser = typeof virtualUsers.$inferSelect;
export type ApiRequest = typeof requests.$inferSelect;
export type RequestInstance = typeof requestInstances.$inferSelect;
export type Schedule = typeof schedules.$inferSelect;
export type Run = typeof runs.$inferSelect;
export type RunResult = typeof runResults.$inferSelect;
export type CosmomanObservation = typeof cosmomanObservations.$inferSelect;
export type User = typeof users.$inferSelect;
export type ExecList = typeof execLists.$inferSelect;
export type ExecListItem = typeof execListItems.$inferSelect;
export type Folder = typeof folders.$inferSelect;

// Referenced by drizzle-kit only; keeps `sql` import used.
export const _sqliteNow = sql`(unixepoch())`;
