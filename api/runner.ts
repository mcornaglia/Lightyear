import { getDb } from "./queries/connection";
import {
  collections,
  execListItems,
  execLists,
  requestInstances,
  requests,
  runs,
  runResults,
  projects,
} from "@db/schema";
import type { ApiRequest, VirtualUser } from "@db/schema";
import { asc, eq, inArray } from "drizzle-orm";
import { FormData, fetch as undiciFetch } from "undici";
import { Blob } from "node:buffer";
import { getEntraAccessToken } from "./tokenService";
import { getRequestDispatcher, getTlsSettings } from "./tlsConfig";
import { resolveAuth } from "./authResolve";
import { buildExecutionQueues, defaultStages, executeUserQueues, isStageless } from "./executionQueues";
import type { ExecStage, TestType } from "./executionQueues";
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  MAX_REQUEST_TIMEOUT_MS,
  MIN_REQUEST_TIMEOUT_MS,
} from "./requestTimeout";
import { beginActiveExecution } from "./activeExecutions";
import { WS_DEFAULT_TIMEOUT_MS, wsExchange, type WsExchangeResult } from "./websocketExchange";
import { effectiveProjectVariables, isSecretKey } from "../src/lib/projectVariables";
import { parseSessionLogin } from "../src/lib/sessionLogin";
import { loginCookie, looksLoggedOut } from "./sessionCookie";
import { parseBrowserAuth } from "../src/lib/browserAuth";
import { browserCookieHeader, browserSiteUrl, refreshBrowserSession } from "./browserSession";
import { openSecrets } from "./projectSecrets";
import {
  interpolateVariables,
  parseMultipartEntries,
  type ProjectVariable,
} from "./requestPayload";

export type HeaderEntry = { key: string; value: string; enabled: boolean };

export type ExecutionOutcome = {
  startedAt: Date;
  finishedAt: Date;
  statusCode: number | null;
  latencyMs: number;
  responseSize: number;
  error: string | null;
  requestHeaders: Record<string, string>;
  requestBody: string | null;
  responseSnippet: string | null;
  responseHeaders: Record<string, string> | null;
};

function parseHeaders(raw: string): HeaderEntry[] {
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed as HeaderEntry[];
  } catch {
    // fall through
  }
  return [];
}

const MAX_SNIPPET = 65536;
const SENSITIVE_REQUEST_HEADERS = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
  "x-auth-token",
  "x-access-token",
]);

function snapshotRequestHeaders(headers: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [
      key,
      SENSITIVE_REQUEST_HEADERS.has(key.toLowerCase()) ? "[redacted]" : value,
    ]),
  );
}

const UNTRUSTED_CERTIFICATE = new Set([
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
]);

function formatTimeout(timeoutMs: number) {
  if (timeoutMs === 3_600_000) return "1 hour";
  if (timeoutMs % 60_000 === 0) return `${timeoutMs / 60_000} minutes`;
  if (timeoutMs % 1_000 === 0) return `${timeoutMs / 1_000} seconds`;
  return `${timeoutMs} ms`;
}

function networkErrorMessage(
  error: unknown,
  timeoutMs: number,
  aborted: boolean,
) {
  if (aborted || (error instanceof Error && error.name === "AbortError")) {
    return `Request timed out after ${formatTimeout(timeoutMs)}.`;
  }

  const cause = error instanceof Error ? error.cause : null;
  const causeCode =
    cause && typeof cause === "object" && "code" in cause
      ? String(cause.code)
      : null;
  if (causeCode === "UND_ERR_HEADERS_TIMEOUT") {
    return `The target API did not send response headers within ${formatTimeout(timeoutMs)}.`;
  }
  if (causeCode === "UND_ERR_BODY_TIMEOUT") {
    return `The target API stopped sending response data for ${formatTimeout(timeoutMs)}.`;
  }
  if (cause instanceof Error && cause.message) {
    if (causeCode != null && UNTRUSTED_CERTIFICATE.has(causeCode)) {
      return `Network request failed: ${cause.message}. The server's certificate comes from a certificate authority Lightyear does not trust: add its root CA (PEM) in Settings → TLS, or turn off certificate verification there.`;
    }
    return `Network request failed: ${cause.message}`;
  }
  return error instanceof Error ? error.message : String(error);
}

// Socket timings and the message log ride along as pseudo headers, shown in the response's Headers and Socket tabs.
function wsTimingHeaders(ws: WsExchangeResult) {
  return {
    "ws-connect-ms": String(ws.connectMs),
    "ws-first-message-ms": String(ws.firstMessageMs),
    "ws-reply-ms": String(ws.replyMs),
    "ws-messages-received": String(ws.messages.length),
    "ws-message-log": JSON.stringify(ws.messages),
  };
}

// Browser socket clients (SignalR's among them) cannot set headers, so servers read the token from ?access_token=.
function withAccessToken(url: string, headers: Record<string, string>) {
  const authorization = Object.entries(headers).find(([key]) => key.toLowerCase() === "authorization")?.[1];
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) {
    throw new Error("Sending the token in the socket URL needs a bearer token: set Bearer or Entra authentication on the request or a parent.");
  }
  const target = new URL(url);
  target.searchParams.set("access_token", token.trim());
  return target.toString();
}

type NegotiateResponse = {
  error?: string;
  url?: string;
  accessToken?: string;
  connectionId?: string;
  connectionToken?: string;
  availableTransports?: Array<{ transport: string }>;
};

// SignalR hands out the one-use connection id the socket must carry. Azure SignalR Service answers
// with another URL and token instead: negotiate again there, and connect with that token.
async function signalRNegotiate(hubUrl: string, headers: Record<string, string>, signal: AbortSignal) {
  let url = new URL(hubUrl);
  url.searchParams.delete("id");
  for (let redirects = 0; redirects < 5; redirects++) {
    const secure = url.protocol === "wss:" || url.protocol === "https:";
    const negotiate = new URL(url);
    negotiate.protocol = secure ? "https:" : "http:";
    negotiate.pathname = negotiate.pathname.replace(/\/?$/, "/negotiate");
    negotiate.searchParams.set("negotiateVersion", "1");
    const res = await undiciFetch(negotiate, { method: "POST", headers, signal, dispatcher: await getRequestDispatcher() });
    const text = (await res.text()).trim();
    if (!res.ok) throw new Error(`SignalR negotiate answered HTTP ${res.status}${text ? ` (${text.slice(0, 300)})` : ""}.`);
    let body: NegotiateResponse;
    try {
      body = JSON.parse(text);
    } catch {
      throw new Error(`SignalR negotiate did not answer JSON: ${text.slice(0, 300)}`);
    }
    if (body.error) throw new Error(`SignalR negotiate failed: ${body.error}`);
    if (body.url) {
      url = new URL(body.url);
      if (body.accessToken) {
        headers = Object.fromEntries(Object.entries(headers).filter(([key]) => key.toLowerCase() !== "authorization"));
        headers.Authorization = `Bearer ${body.accessToken}`;
      }
      continue;
    }
    if (body.availableTransports && !body.availableTransports.some((t) => t.transport === "WebSockets")) {
      throw new Error("The SignalR hub does not offer the WebSockets transport.");
    }
    const id = body.connectionToken ?? body.connectionId;
    if (!id) throw new Error("SignalR negotiate returned no connection id.");
    url.protocol = secure ? "wss:" : "ws:";
    url.searchParams.set("id", id);
    return { url: url.toString(), headers };
  }
  throw new Error("SignalR negotiate redirected more than 5 times.");
}

// The URL and headers the socket connects with, after the request's SignalR and token-in-URL options.
async function socketTarget(
  url: string,
  headers: Record<string, string>,
  options: { wsSignalR?: boolean | null; wsTokenInUrl?: boolean | null },
  signal: AbortSignal,
) {
  const target = options.wsSignalR ? await signalRNegotiate(url, headers, signal) : { url, headers };
  return options.wsTokenInUrl ? { ...target, url: withAccessToken(target.url, target.headers) } : target;
}

/**
 * Executes a single stored API request server-side (no browser CORS limits)
 * and measures wall-clock latency plus response metadata.
 *
 * The auth fields must already be resolved (see authResolve.ts): "inherit"
 * never reaches this function.
 *
 * Values of secret variables ($$name) are blanked in what is recorded of the request.
 */
export async function executeRequest(
  req: Parameters<typeof runRequest>[0],
  variables: ProjectVariable[] = [],
  stopSignal?: AbortSignal,
): Promise<ExecutionOutcome> {
  const outcome = await runRequest(req, variables, stopSignal);
  const secrets = variables
    .filter((v) => v.enabled && isSecretKey(v.key) && v.value.length >= 3)
    .map((v) => v.value)
    .sort((a, b) => b.length - a.length);
  if (secrets.length === 0) return outcome;
  const hide = (text: string) => secrets.reduce((t, secret) => t.split(secret).join("[secret]"), text);
  return {
    ...outcome,
    requestHeaders: Object.fromEntries(Object.entries(outcome.requestHeaders).map(([k, v]) => [k, hide(v)])),
    requestBody: outcome.requestBody == null ? null : hide(outcome.requestBody),
    error: outcome.error == null ? null : hide(outcome.error),
  };
}

async function runRequest(
  req: Pick<
    ApiRequest,
    | "method"
    | "url"
    | "headers"
    | "body"
    | "bodyType"
    | "timeoutMs"
    | "authType"
    | "bearerToken"
    | "basicUsername"
    | "basicPassword"
    | "authScope"
  > & {
    authOwner?: string | null;
    wsMatch?: string | null;
    wsListenUrl?: string | null;
    wsListenMessage?: string | null;
    wsTokenInUrl?: boolean | null;
    wsSignalR?: boolean | null;
  },
  variables: ProjectVariable[] = [],
  stopSignal?: AbortSignal,
): Promise<ExecutionOutcome> {
  const started = performance.now();
  const startedAt = new Date();
  const controller = new AbortController();
  if (stopSignal?.aborted) controller.abort();
  stopSignal?.addEventListener("abort", () => controller.abort(), { once: true });
  const headers: Record<string, string> = {};
  const effectiveTimeoutMs = Math.min(
    MAX_REQUEST_TIMEOUT_MS,
    Math.max(
      MIN_REQUEST_TIMEOUT_MS,
      req.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
    ),
  );
  const timeout =
    effectiveTimeoutMs > 0
      ? setTimeout(() => controller.abort(), effectiveTimeoutMs)
      : null;

  let requestBodyPreview: string | null = null;
  try {
    for (const h of parseHeaders(req.headers)) {
      if (h.enabled && h.key.trim()) {
        const key = interpolateVariables(
          h.key.trim(),
          variables,
          "header name",
        );
        headers[key] = interpolateVariables(
          h.value,
          variables,
          `header ${key}`,
        );
      }
    }

    const url = interpolateVariables(req.url, variables, "URL");
    const bearerToken = req.bearerToken
      ? interpolateVariables(req.bearerToken, variables, "bearer token")
      : req.bearerToken;
    const basicUsername = req.basicUsername
      ? interpolateVariables(
          req.basicUsername,
          variables,
          "basic auth username",
        )
      : req.basicUsername;
    const basicPassword = req.basicPassword
      ? interpolateVariables(
          req.basicPassword,
          variables,
          "basic auth password",
        )
      : req.basicPassword;
    // A session or browser login's JSON is resolved by the login itself.
    const authScope = req.authScope && req.authType !== "session" && req.authType !== "browser"
      ? interpolateVariables(req.authScope, variables, "authentication scope")
      : req.authScope;

    // Inject authentication for SSO-protected APIs.
    const hasAuthHeader = Object.keys(headers).some(
      (k) => k.toLowerCase() === "authorization",
    );
    if (!hasAuthHeader && req.authType === "bearer" && bearerToken) {
      headers["Authorization"] = `Bearer ${bearerToken.trim()}`;
    } else if (
      !hasAuthHeader &&
      req.authType === "basic" &&
      basicUsername != null
    ) {
      // A pasted mask (e.g. from a hidden field) is sent as-is and rejected by the server with a redirect to its login page.
      if (basicPassword && /^[•●*]+$/.test(basicPassword)) {
        throw new Error("The basic auth password is a mask (••••), not the real password: re-enter it in the request's authentication.");
      }
      headers["Authorization"] =
        "Basic " +
        Buffer.from(`${basicUsername}:${basicPassword ?? ""}`).toString(
          "base64",
        );
    } else if (!hasAuthHeader && req.authType === "entra") {
      const token = await getEntraAccessToken(authScope);
      headers["Authorization"] = `Bearer ${token}`;
    }

    // Session auth: sign in once and send the cookies; a Cookie header set on the request itself wins.
    const login = req.authType === "session" ? parseSessionLogin(authScope) : null;
    if (req.authType === "session" && !login) {
      throw new Error("Session login is not configured: set its URL in the authentication.");
    }
    const ownCookie = Object.keys(headers).some((k) => k.toLowerCase() === "cookie");
    if (login && !ownCookie) {
      headers["Cookie"] = await loginCookie(login, variables, controller.signal);
    }

    // Browser auth: send the cookies captured when the user signed in through a browser window.
    const browserAuth = req.authType === "browser" ? parseBrowserAuth(authScope) : null;
    if (req.authType === "browser" && !browserAuth) {
      throw new Error("Browser session is not configured: set its sign-in URL in the authentication.");
    }
    const browserSite = browserAuth ? browserSiteUrl(browserAuth, variables) : null;
    if (browserSite && !ownCookie) {
      headers["Cookie"] = browserCookieHeader(req.authOwner, browserSite, url);
    }

    if (req.method === "WS") {
      // The exchange keeps its own clock (with a fallback when the request has no timeout).
      if (timeout) clearTimeout(timeout);
      const message =
        req.bodyType !== "none" && req.body
          ? interpolateVariables(req.body, variables, "message")
          : null;
      const timeoutMs = effectiveTimeoutMs || WS_DEFAULT_TIMEOUT_MS;
      const target = await socketTarget(url, headers, req, AbortSignal.any([controller.signal, AbortSignal.timeout(timeoutMs)]));
      const ws = await wsExchange({
        url: target.url,
        headers: target.headers,
        message,
        match: req.wsMatch ? interpolateVariables(req.wsMatch, variables, "awaited reply") : "",
        timeoutMs,
        signal: controller.signal,
        dispatcher: await getRequestDispatcher(),
        tls: await getTlsSettings(),
      });
      return {
        // 101 Switching Protocols: the handshake succeeded and the awaited reply arrived.
        statusCode: 101,
        startedAt,
        finishedAt: new Date(),
        // The time a WebSocket reply takes is what charts and metrics track.
        latencyMs: ws.replyMs,
        responseSize: Buffer.byteLength(ws.reply),
        error: null,
        requestHeaders: snapshotRequestHeaders(headers),
        requestBody: message,
        responseSnippet: ws.reply.slice(0, MAX_SNIPPET),
        responseHeaders: wsTimingHeaders(ws),
      };
    }
    if (
      req.bodyType === "json" &&
      !Object.keys(headers).some((k) => k.toLowerCase() === "content-type")
    ) {
      headers["Content-Type"] = "application/json";
    }

    if (
      req.bodyType === "form" &&
      !Object.keys(headers).some((k) => k.toLowerCase() === "content-type")
    ) {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
    }

    let requestBody: string | FormData | undefined;
    if (
      req.bodyType !== "none" &&
      req.body != null &&
      req.body !== "" &&
      !["GET", "HEAD"].includes(req.method)
    ) {
      if (req.bodyType === "multipart") {
        const formData = new FormData();
        const multipartPreview: Array<Record<string, string>> = [];
        for (const entry of parseMultipartEntries(req.body)) {
          if (!entry.enabled || !entry.name.trim()) continue;
          const name = interpolateVariables(
            entry.name.trim(),
            variables,
            "form field name",
          );
          if (entry.kind === "file") {
            if (!entry.data || !entry.fileName) {
              throw new Error(`Choose a file for multipart field "${name}".`);
            }
            const fileName = interpolateVariables(
              entry.fileName,
              variables,
              `filename for ${name}`,
            );
            formData.append(
              name,
              new Blob([Buffer.from(entry.data, "base64")], {
                type: entry.mimeType || "application/octet-stream",
              }),
              fileName,
            );
            multipartPreview.push({ name, kind: "file", fileName });
          } else {
            const value = interpolateVariables(
              entry.value ?? "",
              variables,
              `form field ${name}`,
            );
            formData.append(name, value);
            multipartPreview.push({ name, kind: "field", value });
          }
        }
        // A hand-authored multipart Content-Type does not contain the boundary
        // generated by FormData, so always let undici provide the correct one.
        for (const key of Object.keys(headers)) {
          if (key.toLowerCase() === "content-type") delete headers[key];
        }
        requestBody = formData;
        requestBodyPreview = JSON.stringify(multipartPreview, null, 2);
      } else {
        requestBody = interpolateVariables(req.body, variables, "request body");
        requestBodyPreview = requestBody;
      }
    }

    const sendHttp = async (): Promise<ExecutionOutcome> => {
      const outcome = await sendOnce();
      if (ownCookie || !looksLoggedOut(outcome.statusCode, outcome.responseHeaders?.location)) return outcome;
      if (browserSite) {
        // The session may still be alive in the browser profile (single sign-on): renew it out of sight and try once more.
        const expired = headers["Cookie"];
        if (!(await refreshBrowserSession(req.authOwner, browserSite))) return outcome;
        headers["Cookie"] = browserCookieHeader(req.authOwner, browserSite, url);
        return headers["Cookie"] === expired ? outcome : sendOnce();
      }
      if (!login) return outcome;
      // The session expired or was never accepted: sign in again, once.
      headers["Cookie"] = await loginCookie(login, variables, controller.signal, true);
      return sendOnce();
    };
    const sendOnce = async (): Promise<ExecutionOutcome> => {
      const res = await undiciFetch(url, {
        method: req.method,
        headers,
        body: requestBody,
        signal: controller.signal,
        redirect: "manual",
        dispatcher: await getRequestDispatcher(),
      });

      const buf = await res.arrayBuffer();
      let snippet: string | null = null;
      try {
        snippet = new TextDecoder().decode(buf.slice(0, MAX_SNIPPET));
      } catch {
        snippet = null;
      }
      return {
        statusCode: res.status,
        startedAt,
        finishedAt: new Date(),
        latencyMs: Math.round(performance.now() - started),
        responseSize: buf.byteLength,
        error: null,
        requestHeaders: snapshotRequestHeaders(headers),
        requestBody: requestBodyPreview,
        responseSnippet: snippet,
        responseHeaders: Object.fromEntries(res.headers.entries()),
      };
    };
    if (!req.wsListenUrl?.trim()) return await sendHttp();

    // Listen on a socket first, so the message the HTTP call makes the server push is not missed.
    // The exchange keeps the clock, as for WS requests.
    if (timeout) clearTimeout(timeout);
    let http: ExecutionOutcome | null = null;
    const socketUrl = interpolateVariables(req.wsListenUrl.trim(), variables, "socket URL");
    const timeoutMs = effectiveTimeoutMs || WS_DEFAULT_TIMEOUT_MS;
    try {
      const target = await socketTarget(socketUrl, headers, req, AbortSignal.any([controller.signal, AbortSignal.timeout(timeoutMs)]));
      const ws = await wsExchange({
        url: target.url,
        headers: target.headers,
        message: req.wsListenMessage
          ? interpolateVariables(req.wsListenMessage, variables, "socket message")
          : null,
        match: req.wsMatch ? interpolateVariables(req.wsMatch, variables, "awaited socket message") : "",
        timeoutMs,
        signal: controller.signal,
        dispatcher: await getRequestDispatcher(),
        tls: await getTlsSettings(),
        trigger: async () => {
          const sentAt = performance.now();
          // Timed from the send: the handshake before it is the socket's.
          http = { ...(await sendHttp()), latencyMs: Math.round(performance.now() - sentAt) };
          // A failed call pushes nothing worth waiting for.
          if (http.statusCode! >= 400) throw new Error(`HTTP ${http.statusCode}`);
        },
      });
      const done = (http as ExecutionOutcome | null)!;
      return {
        ...done,
        finishedAt: new Date(),
        // From sending the HTTP call until the socket message: what charts and metrics track.
        latencyMs: ws.replyMs,
        responseHeaders: { ...done.responseHeaders, "ws-http-ms": String(done.latencyMs), ...wsTimingHeaders(ws) },
      };
    } catch (err) {
      const done = http as ExecutionOutcome | null;
      if (!done) throw err;
      if (done.statusCode! >= 400) return done;
      // The call worked but the socket message never came: the run fails, keeping the HTTP response to look at.
      const reason = networkErrorMessage(err, effectiveTimeoutMs, false);
      return {
        ...done,
        statusCode: null,
        finishedAt: new Date(),
        error: `HTTP ${done.statusCode} in ${done.latencyMs} ms, but the socket failed: ${reason}`,
        responseHeaders: { ...done.responseHeaders, "ws-http-ms": String(done.latencyMs) },
      };
    }
  } catch (err) {
    const latencyMs = Math.round(performance.now() - started);
    const message = networkErrorMessage(
      err,
      effectiveTimeoutMs,
      controller.signal.aborted,
    );
    return {
      statusCode: null,
      startedAt,
      finishedAt: new Date(),
      latencyMs,
      responseSize: 0,
      error: message,
      requestHeaders: snapshotRequestHeaders(headers),
      requestBody: requestBodyPreview,
      responseSnippet: null,
      responseHeaders: null,
    };
  } finally {
    if (timeout) clearTimeout(timeout);
    // Ends an HTTP call still running when its socket gave up first.
    controller.abort();
  }
}

async function projectVariablesForCollection(
  collectionId?: number | null,
  environment?: string | null,
) {
  if (collectionId == null) return [];
  const db = getDb();
  const collection = await db.query.collections.findFirst({
    where: eq(collections.id, collectionId),
  });
  if (collection?.projectId == null) return [];
  const project = await db.query.projects.findFirst({
    where: eq(projects.id, collection.projectId),
  });
  return effectiveProjectVariables(project && openSecrets(project), environment);
}

/** Stop controllers of execution list runs still in progress, by run id. */
const runStops = new Map<number, AbortController>();

/** Abort in-flight calls of a running list and skip the ones not started yet. */
export function stopRun(runId: number) {
  const stop = runStops.get(runId);
  stop?.abort();
  return { stopped: stop != null };
}

/** Whether this process is still executing the run. */
export const isRunActive = (runId: number) => runStops.has(runId);

async function recordRun(
  triggerType: "manual" | "schedule" | "sequence" | "list",
  opts: {
    collectionId?: number;
    collectionName?: string;
    scheduleId?: number;
    execListId?: number;
    plannedTotal?: number;
    testType?: TestType;
    userCount?: number;
    rounds?: number;
    rampDelayMs?: number;
  },
): Promise<number> {
  const db = getDb();
  const [{ id }] = await db
    .insert(runs)
    .values({
      triggerType,
      collectionId: opts.collectionId ?? null,
      collectionName: opts.collectionName ?? null,
      scheduleId: opts.scheduleId ?? null,
      execListId: opts.execListId ?? null,
      plannedTotal: opts.plannedTotal ?? null,
      testType: opts.testType ?? null,
      userCount: opts.userCount ?? null,
      rounds: opts.rounds ?? null,
      rampDelayMs: opts.rampDelayMs ?? null,
      startedAt: new Date(),
    })
    .returning({ id: runs.id });
  return id;
}

async function finalizeRun(runId: number) {
  const db = getDb();
  const results = await db
    .select()
    .from(runResults)
    .where(eq(runResults.runId, runId));
  const ok = results.filter(
    (r) => r.statusCode != null && r.statusCode < 400,
  ).length;
  const fail = results.filter(
    (r) => r.statusCode != null && r.statusCode >= 400,
  ).length;
  const err = results.filter((r) => r.statusCode == null).length;
  await db
    .update(runs)
    .set({
      finishedAt: new Date(),
      total: results.length,
      okCount: ok,
      failCount: fail,
      errorCount: err,
    })
    .where(eq(runs.id, runId));
}

async function persistResult(
  runId: number,
  req: {
    id?: number;
    instanceId?: number;
    name: string;
    method: string;
    url: string;
  },
  outcome: ExecutionOutcome,
  execution?: { execListItemId: number; userIndex: number; userName: string; executionNumber: number; stageName: string | null },
) {
  await getDb()
    .insert(runResults)
    .values({
      runId,
      ...execution,
      requestId: req.id ?? null,
      instanceId: req.instanceId ?? null,
      requestName: req.name,
      method: req.method,
      url: req.url,
      statusCode: outcome.statusCode,
      latencyMs: outcome.latencyMs,
      startedAt: outcome.startedAt,
      finishedAt: outcome.finishedAt,
      responseSize: outcome.responseSize,
      error: outcome.error,
      requestHeaders: JSON.stringify(outcome.requestHeaders),
      requestBody: outcome.requestBody,
      responseSnippet: outcome.responseSnippet,
      responseHeaders: outcome.responseHeaders
        ? JSON.stringify(outcome.responseHeaders)
        : null,
    });
}

/** Run one stored request, persist the run + result, return the outcome. */
export async function runSingleRequest(
  requestId: number,
  triggerType: "manual" | "schedule" = "manual",
  scheduleId?: number,
) {
  const db = getDb();
  const req = await db.query.requests.findFirst({
    where: eq(requests.id, requestId),
  });
  if (!req) throw new Error(`Request ${requestId} not found`);

  const runId = await recordRun(triggerType, {
    collectionId: req.collectionId,
    scheduleId,
  });
  const auth = await resolveAuth(req, req);
  const variables = await projectVariablesForCollection(req.collectionId);
  const outcome = await executeRequest({ ...req, ...auth }, variables);
  await persistResult(runId, req, outcome);
  await finalizeRun(runId);
  return { runId, outcome };
}

/**
 * Run every request of a collection sequentially (chained, in sort order),
 * persisting one run with one result per request.
 */
export async function runCollection(
  collectionId: number,
  triggerType: "manual" | "schedule" = "manual",
  scheduleId?: number,
) {
  const db = getDb();
  const collection = await db.query.collections.findFirst({
    where: eq(collections.id, collectionId),
  });
  if (!collection) throw new Error(`Collection ${collectionId} not found`);

  const reqs = await db
    .select()
    .from(requests)
    .where(eq(requests.collectionId, collectionId))
    .orderBy(asc(requests.sortOrder), asc(requests.id));

  const runId = await recordRun(triggerType, {
    collectionId,
    collectionName: collection.name,
    scheduleId,
  });

  for (const req of reqs) {
    // Requests may sit in different folders, so resolve inheritance per request.
    const auth = await resolveAuth(req, req);
    const variables = await projectVariablesForCollection(req.collectionId);
    const outcome = await executeRequest({ ...req, ...auth }, variables);
    await persistResult(runId, req, outcome);
  }
  await finalizeRun(runId);
  return { runId, count: reqs.length };
}

/** Ad-hoc execution of an unsaved request definition (for the editor's Send). */
export async function runAdhoc(input: {
  name: string;
  method: ApiRequest["method"];
  url: string;
  headers: string;
  body: string | null;
  bodyType: ApiRequest["bodyType"];
  timeoutMs: number;
  authType: ApiRequest["authType"];
  bearerToken: string | null;
  basicUsername: string | null;
  basicPassword: string | null;
  authScope: string | null;
  requestId?: number;
  instanceId?: number;
  collectionId?: number;
  folderId?: number | null;
  wsMatch?: string | null;
  wsListenUrl?: string | null;
  wsListenMessage?: string | null;
  wsTokenInUrl?: boolean | null;
  wsSignalR?: boolean | null;
  environment?: string | null;
}) {
  const endActiveExecution = beginActiveExecution(
    input.requestId,
    input.instanceId,
  );
  try {
    const runId = await recordRun("manual", {
      collectionId: input.collectionId,
    });
    // "inherit" comes from the editor: resolve it against the saved parents.
    const auth =
      input.authType === "inherit"
        ? await resolveAuth(input, {
            folderId: input.folderId,
            collectionId: input.collectionId,
          }, input.environment)
        : input;
    const variables = await projectVariablesForCollection(
      input.collectionId,
      input.environment,
    );
    const outcome = await executeRequest({ ...input, ...auth }, variables);
    await persistResult(
      runId,
      {
        id: input.requestId,
        instanceId: input.instanceId,
        name: input.name,
        method: input.method,
        url: input.url,
      },
      outcome,
    );
    await finalizeRun(runId);
    return { runId, outcome };
  } finally {
    endActiveExecution();
  }
}

/** The editor's request as a curl command, with auth and variables resolved as Send would. */
export async function requestAsCurl(input: Parameters<typeof runAdhoc>[0], shell: "bash" | "cmd") {
  const auth = input.authType === "inherit"
    ? await resolveAuth(input, { folderId: input.folderId, collectionId: input.collectionId }, input.environment)
    : input;
  const variables = await projectVariablesForCollection(input.collectionId, input.environment);
  const fill = (value: string, where: string) => interpolateVariables(value, variables, where);
  const headers: Record<string, string> = {};
  for (const h of parseHeaders(input.headers)) {
    if (h.enabled && h.key.trim()) headers[fill(h.key.trim(), "header name")] = fill(h.value, "header");
  }
  const has = (name: string) => Object.keys(headers).some((k) => k.toLowerCase() === name);
  if (!has("authorization")) {
    if (auth.authType === "bearer" && auth.bearerToken) headers["Authorization"] = `Bearer ${fill(auth.bearerToken, "bearer token").trim()}`;
    else if (auth.authType === "basic" && auth.basicUsername != null)
      headers["Authorization"] = "Basic " + Buffer.from(`${fill(auth.basicUsername, "username")}:${fill(auth.basicPassword ?? "", "password")}`).toString("base64");
    else if (auth.authType === "entra") headers["Authorization"] = `Bearer ${await getEntraAccessToken(auth.authScope ? fill(auth.authScope, "scope") : auth.authScope)}`;
  }
  if (input.bodyType === "json" && !has("content-type")) headers["Content-Type"] = "application/json";
  if (input.bodyType === "form" && !has("content-type")) headers["Content-Type"] = "application/x-www-form-urlencoded";

  const quote = shell === "bash"
    ? (v: string) => `'${v.replaceAll("'", `'\\''`)}'`
    : (v: string) => `"${v.replaceAll('"', '\\"').replaceAll("%", "%%")}"`;
  const parts = [`curl -X ${input.method === "WS" ? "GET" : input.method} ${quote(fill(input.url, "URL"))}`];
  const withBody = input.bodyType !== "none" && input.body && !["GET", "HEAD", "WS"].includes(input.method);
  for (const [key, value] of Object.entries(headers)) {
    // curl sets the multipart boundary itself.
    if (withBody && input.bodyType === "multipart" && key.toLowerCase() === "content-type") continue;
    parts.push(`-H ${quote(`${key}: ${value}`)}`);
  }
  if (withBody && input.bodyType === "multipart") {
    for (const entry of parseMultipartEntries(input.body!)) {
      if (!entry.enabled || !entry.name.trim()) continue;
      const name = fill(entry.name.trim(), "form field name");
      parts.push(`-F ${quote(entry.kind === "file" ? `${name}=@${entry.fileName ?? "file"}` : `${name}=${fill(entry.value ?? "", "form field")}`)}`);
    }
  } else if (withBody) {
    parts.push(`--data-raw ${quote(fill(input.body!, "request body"))}`);
  }
  return parts.join(shell === "bash" ? " \\\n  " : " ^\n  ");
}

/**
 * Start an execution list run.
 *
 * Creates the run record immediately (with the planned number of calls) and
 * executes the queue in the background, so the caller can poll progress via
 * the run id.
 *
 * Users walk the list's execution schema (ordered stages, each parallel or
 * sequential and repeated N times; list order when unset) for every round. The selected test type
 * controls whether user queues start together, at intervals, or in sequence.
 *
 * Every execution is persisted as a normal run result, so metrics per API
 * keep working.
 */
export async function startExecList(
  listId: number,
  users = 1,
  rounds = 1,
  triggerType: "manual" | "schedule" | "list" = "manual",
  virtualUserProfiles: VirtualUser[] = [],
  scheduleId?: number,
  options: { testType: TestType; rampDelayMs: number } = { testType: "concurrent", rampDelayMs: 1000 },
) {
  const db = getDb();
  const list = await db.query.execLists.findFirst({
    where: eq(execLists.id, listId),
  });
  if (!list) throw new Error(`Execution list ${listId} not found`);

  const items = await db
    .select()
    .from(execListItems)
    .where(eq(execListItems.listId, listId))
    .orderBy(asc(execListItems.position), asc(execListItems.id));
  if (items.length === 0)
    throw new Error(`Execution list "${list.name}" has no APIs`);

  const reqs = await db
    .select()
    .from(requests)
    .where(
      inArray(
        requests.id,
        items.map((i) => i.requestId),
      ),
    );
  const byId = new Map(reqs.map((r) => [r.id, r]));
  const instances =
    items.filter((item) => item.instanceId != null).length === 0
      ? []
      : await db
          .select()
          .from(requestInstances)
          .where(
            inArray(
              requestInstances.id,
              items.flatMap((item) =>
                item.instanceId == null ? [] : [item.instanceId],
              ),
            ),
          );
  const instanceById = new Map(instances.map((instance) => [instance.id, instance]));
  const targetsByItemId = new Map(
    items.flatMap((item) => {
      const request = byId.get(item.requestId);
      if (!request) return [];
      if (item.instanceId == null) return [[item.id, { ...request, execListItemId: item.id }] as const];
      const instance = instanceById.get(item.instanceId);
      if (!instance) return [];
      return [[
        item.id,
        {
          ...request,
          execListItemId: item.id,
          instanceId: instance.id,
          name: instance.name,
          url: instance.url,
          body: instance.body,
          bodyType: instance.bodyType,
        },
      ] as const];
    }),
  );

  // Each virtual user runs every API in every round. Keeping one queue per
  // user makes the total explicit: APIs × users × rounds, rather than merely
  // using users as a concurrency limit. With per-stage overrides, stages run
  // one after another, each with its own users, rounds and test type.
  const stages = list.plan?.stages ?? defaultStages(items.map((item) => item.id));
  const baseUsers = virtualUserProfiles.length || users;
  const perStage = stages.some((s) => s.users != null || s.rounds != null || s.testType != null || s.rampDelayMs != null);
  type Target = ApiRequest & { execListItemId: number; stageName?: string };
  // Stageless lists record no stage at all.
  const staged = !isStageless(stages, items.map((item) => item.id));
  const tagStage = (req: Target, stage: ExecStage): Target =>
    staged ? { ...req, stageName: stage.name?.trim() || `Stage ${stages.indexOf(stage) + 1}` } : req;
  const phases = perStage
    ? stages.map((stage) => ({
        queues: buildExecutionQueues<Target>([stage], targetsByItemId, stage.users ?? baseUsers, stage.rounds ?? rounds, tagStage),
        testType: stage.testType ?? options.testType,
        rampDelayMs: stage.rampDelayMs ?? options.rampDelayMs,
      }))
    : [{ queues: buildExecutionQueues<Target>(stages, targetsByItemId, baseUsers, rounds, tagStage), ...options }];
  const workQueues = phases.flatMap((phase) => phase.queues);
  if (workQueues.every((queue) => queue.length === 0))
    throw new Error(`All APIs of list "${list.name}" have been deleted`);

  const runId = await recordRun(triggerType, {
    collectionName: `List: ${list.name}`,
    scheduleId,
    execListId: listId,
    plannedTotal: workQueues.reduce((total, queue) => total + queue.flat().length, 0),
    testType: options.testType,
    userCount: Math.max(...phases.map((phase) => phase.queues.length)),
    rounds,
    rampDelayMs: options.testType === "ramp" ? options.rampDelayMs : undefined,
  });

  const stop = new AbortController();
  runStops.set(runId, stop);
  const workerCount = Math.max(...phases.map((phase) => phase.queues.length));
  // Capture before workers start consuming their queues.
  const planned = workQueues.reduce((total, queue) => total + queue.flat().length, 0);
  // Per user, so numbering continues across stages.
  const countsByUser = new Map<number, Map<number, number>>();

  async function worker(work: Target[][], index: number) {
    // A stage may have more users than profiles: they take turns.
    const virtualUser = virtualUserProfiles.length ? virtualUserProfiles[index % virtualUserProfiles.length] : undefined;
    const executionCounts = countsByUser.get(index) ?? new Map<number, number>();
    countsByUser.set(index, executionCounts);
    for (const step of work) {
      if (stop.signal.aborted) return;
      // Calls in one step run concurrently; numbering is assigned before awaiting.
      await Promise.all(step.map((req) => call(req)));
    }

    async function call(req: Target) {
      const executionNumber = (executionCounts.get(req.execListItemId) ?? 0) + 1;
      executionCounts.set(req.execListItemId, executionNumber);
      const started = performance.now();
      const startedAt = new Date();
      let outcome: ExecutionOutcome;
      try {
        const auth = virtualUser
          ? {
              authType: virtualUser.authType,
              bearerToken: virtualUser.bearerToken,
              basicUsername: virtualUser.basicUsername,
              basicPassword: virtualUser.basicPassword,
              authScope: null,
            }
          : await resolveAuth(req, req);
        const variables = await projectVariablesForCollection(req.collectionId);
        outcome = await executeRequest({ ...req, ...auth }, variables, stop.signal);
      } catch (err) {
        outcome = {
          startedAt,
          finishedAt: new Date(),
          statusCode: null,
          latencyMs: Math.round(performance.now() - started),
          responseSize: 0,
          error: err instanceof Error ? err.message : String(err),
          requestHeaders: {},
          requestBody: null,
          responseSnippet: null,
          responseHeaders: null,
        };
        console.error(`[runner] list ${listId} API ${req.id} failed:`, err);
      }
      // Calls dropped by Stop are not recorded.
      if (stop.signal.aborted) return;
      await persistResult(runId, req, outcome, {
        execListItemId: req.execListItemId,
        userIndex: index + 1,
        userName: virtualUser?.name ?? `User ${index + 1}`,
        executionNumber,
        stageName: req.stageName ?? null,
      });
    }
  }

  void (async () => {
    try {
      for (const phase of phases) {
        if (stop.signal.aborted) break;
        await executeUserQueues(phase.queues, phase.testType, phase.rampDelayMs, worker);
      }
    } catch (err) {
      console.error(`Execution list run ${runId} failed:`, err);
    } finally {
      runStops.delete(runId);
      await finalizeRun(runId).catch(() => {});
    }
  })();

  return { runId, planned, workers: workerCount };
}
