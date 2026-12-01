// Parsing logic for importing API collections.
// Supports:
//   1. OpenAPI 3.x documents (JSON or YAML) — e.g. Swagger exports
//   2. Postman Collection v2.x (https://schema.getpostman.com/) incl. folders
//   3. Native format: { "name": "...", "requests": [ { name, method, url,
//      headers: [{key,value,enabled}], body, bodyType, authType, ... } ] }

import { parse as parseYaml } from "yaml";
import type { ApiRequest } from "@db/schema";

export type HeaderEntry = { key: string; value: string; enabled: boolean };

export type ParsedRequest = {
  name: string;
  method: ApiRequest["method"];
  url: string;
  headers: HeaderEntry[];
  body: string | null;
  bodyType: ApiRequest["bodyType"];
  authType: ApiRequest["authType"];
  bearerToken: string | null;
  basicUsername: string | null;
  basicPassword: string | null;
  // Folder name inside the collection (null = collection root)
  folder: string | null;
  // Nested placement (outermost first); only the native format carries it. Wins over `folder`.
  folderPath?: FolderStep[];
};

export type FolderStep = { name: string; type: "topic" | "folder" };

export type ParsedCollection = {
  name: string;
  requests: ParsedRequest[];
  warnings: string[];
};

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

function normalizeMethod(raw: unknown, warnings: string[], ctx: string) {
  const m = String(raw ?? "GET").toUpperCase();
  if ((METHODS as string[]).includes(m)) return m as ApiRequest["method"];
  warnings.push(`"${ctx}": unknown method "${m}", defaulted to GET`);
  return "GET" as const;
}

// ── OpenAPI 3.x ─────────────────────────────────────────────────────────────

type OaSchema = {
  type?: string;
  format?: string;
  properties?: Record<string, OaSchema>;
  items?: OaSchema;
  required?: string[];
  enum?: unknown[];
  example?: unknown;
  default?: unknown;
  $ref?: string;
  allOf?: OaSchema[];
  oneOf?: OaSchema[];
  anyOf?: OaSchema[];
};

type OaParameter = {
  name?: string;
  in?: "query" | "header" | "path" | "cookie";
  required?: boolean;
  schema?: OaSchema;
  example?: unknown;
};

type OaOperation = {
  operationId?: string;
  summary?: string;
  tags?: string[];
  parameters?: OaParameter[];
  requestBody?: {
    required?: boolean;
    content?: Record<string, { schema?: OaSchema; example?: unknown }>;
  };
  security?: unknown[];
};

type OaDocument = {
  openapi?: string;
  info?: { title?: string; version?: string };
  servers?: { url?: string }[];
  paths?: Record<
    string,
    Record<string, OaOperation | OaParameter[] | undefined>
  >;
  components?: {
    schemas?: Record<string, OaSchema>;
    securitySchemes?: Record<
      string,
      { type?: string; scheme?: string; bearerFormat?: string }
    >;
  };
  security?: unknown[];
};

/** Resolves a local $ref like "#/components/schemas/Pet" against the doc. */
function makeResolver(doc: OaDocument) {
  return function resolve<T>(node: T, seen = new Set<string>()): T {
    let current = node;
    while (
      current &&
      typeof current === "object" &&
      "$ref" in (current as Record<string, unknown>)
    ) {
      const ref = String((current as Record<string, unknown>).$ref);
      if (!ref.startsWith("#/") || seen.has(ref)) break;
      seen.add(ref);
      const target = ref
        .slice(2)
        .split("/")
        .reduce<unknown>(
          (acc, part) =>
            acc && typeof acc === "object"
              ? (acc as Record<string, unknown>)[part]
              : undefined,
          doc,
        );
      if (target === undefined) break;
      current = target as T;
    }
    return current;
  };
}

/** Builds a small example payload from a schema (examples win, then types). */
function sampleFromSchema(
  schema: OaSchema | undefined,
  resolve: ReturnType<typeof makeResolver>,
  depth = 0,
): unknown {
  if (!schema || depth > 6) return null;
  const s = resolve(schema);
  if (s.example !== undefined) return s.example;
  if (s.default !== undefined) return s.default;
  if (s.enum && s.enum.length > 0) return s.enum[0];
  if (s.allOf && s.allOf.length > 0) {
    return Object.assign(
      {},
      ...s.allOf.map((sub) => {
        const v = sampleFromSchema(sub, resolve, depth + 1);
        return v && typeof v === "object" && !Array.isArray(v) ? v : {};
      }),
    );
  }
  const comb = s.oneOf ?? s.anyOf;
  if (comb && comb.length > 0)
    return sampleFromSchema(comb[0], resolve, depth + 1);

  const type =
    s.type ?? (s.properties ? "object" : s.items ? "array" : undefined);
  switch (type) {
    case "object": {
      const out: Record<string, unknown> = {};
      for (const [key, prop] of Object.entries(s.properties ?? {})) {
        out[key] = sampleFromSchema(prop, resolve, depth + 1);
      }
      return out;
    }
    case "array":
      return [sampleFromSchema(s.items, resolve, depth + 1)];
    case "integer":
    case "number":
      return 0;
    case "boolean":
      return true;
    case "string":
      switch (s.format) {
        case "date-time":
          return "2026-01-01T00:00:00Z";
        case "date":
          return "2026-01-01";
        case "email":
          return "user@example.com";
        case "uuid":
          return "00000000-0000-0000-0000-000000000000";
        default:
          return "string";
      }
    default:
      return null;
  }
}

function paramPlaceholder(p: OaParameter): string {
  const ex = p.example ?? p.schema?.example ?? p.schema?.default ?? undefined;
  if (ex === undefined || ex === null) return "";
  return String(ex);
}

function parseOpenApi(doc: OaDocument, warnings: string[]): ParsedCollection {
  const resolve = makeResolver(doc);
  const baseUrl = doc.servers?.find((s) => s?.url)?.url ?? "";
  if (!baseUrl) {
    warnings.push(
      "No servers[] entry — URLs contain only paths, set the host yourself",
    );
  } else if (baseUrl.startsWith("/")) {
    warnings.push(
      `Relative server URL "${baseUrl}" — prepend your host after import`,
    );
  }

  // Pick a default auth strategy from the declared security schemes.
  const schemes = doc.components?.securitySchemes ?? {};
  let defaultAuth: Pick<
    ParsedRequest,
    "authType" | "bearerToken" | "basicUsername" | "basicPassword"
  > = {
    authType: "inherit",
    bearerToken: null,
    basicUsername: null,
    basicPassword: null,
  };
  for (const scheme of Object.values(schemes)) {
    if (scheme.type === "oauth2" || scheme.type === "openIdConnect") {
      defaultAuth = {
        authType: "entra",
        bearerToken: null,
        basicUsername: null,
        basicPassword: null,
      };
      warnings.push(
        "OAuth2/OIDC security scheme detected — requests are set to Microsoft Entra SSO auth (configure it in Settings)",
      );
      break;
    }
    if (scheme.type === "http" && scheme.scheme?.toLowerCase() === "basic") {
      defaultAuth = {
        authType: "basic",
        bearerToken: null,
        basicUsername: "",
        basicPassword: "",
      };
      warnings.push(
        "HTTP basic security scheme detected — fill in username/password (or set them once on the project/collection)",
      );
    }
    if (scheme.type === "http" && scheme.scheme?.toLowerCase() === "bearer") {
      defaultAuth = {
        authType: "bearer",
        bearerToken: "",
        basicUsername: null,
        basicPassword: null,
      };
    }
  }

  const requests: ParsedRequest[] = [];
  for (const [path, pathItem] of Object.entries(doc.paths ?? {})) {
    if (!pathItem || typeof pathItem !== "object") continue;
    const sharedParams = Array.isArray(pathItem.parameters)
      ? (pathItem.parameters as OaParameter[])
      : [];

    for (const [methodRaw, op] of Object.entries(pathItem)) {
      if (methodRaw === "parameters") continue;
      const method = methodRaw.toUpperCase();
      if (!(METHODS as string[]).includes(method)) continue;
      if (!op || Array.isArray(op) || typeof op !== "object") continue;
      const operation = op as OaOperation;

      const name =
        operation.operationId ?? operation.summary ?? `${method} ${path}`;

      const params = [...sharedParams, ...(operation.parameters ?? [])].map(
        (p) => resolve(p),
      );

      // URL: base + path + required query params as placeholders
      const queryParts = params
        .filter((p) => p.in === "query" && p.required)
        .map((p) => `${p.name}=${paramPlaceholder(p)}`);
      let url = `${baseUrl}${path}`;
      if (queryParts.length) url += `?${queryParts.join("&")}`;

      // Headers: required header params (+ Content-Type added with the body)
      const headers: HeaderEntry[] = params
        .filter((p) => p.in === "header" && p.required)
        .map((p) => ({
          key: p.name ?? "",
          value: paramPlaceholder(p),
          enabled: true,
        }));

      // Body: prefer JSON content, then urlencoded form, then anything else
      let body: string | null = null;
      let bodyType: ApiRequest["bodyType"] = "none";
      const content = operation.requestBody?.content ?? {};
      const jsonType = Object.keys(content).find((ct) =>
        ct.toLowerCase().includes("json"),
      );
      const formType = Object.keys(content).find(
        (ct) => ct === "application/x-www-form-urlencoded",
      );
      const chosenType = jsonType ?? formType ?? Object.keys(content)[0];
      if (chosenType) {
        const media = content[chosenType];
        const sample =
          media.example !== undefined
            ? media.example
            : sampleFromSchema(media.schema, resolve);
        if (jsonType) {
          body = sample != null ? JSON.stringify(sample, null, 2) : "";
          bodyType = "json";
        } else if (formType) {
          const s = resolve(media.schema ?? {});
          body = Object.keys(s.properties ?? {})
            .map((k) => `${encodeURIComponent(k)}=`)
            .join("&");
          bodyType = "form";
        } else {
          body = sample != null ? String(sample) : "";
          bodyType = "text";
        }
        if (
          chosenType !== "application/x-www-form-urlencoded" &&
          !headers.some((h) => h.key.toLowerCase() === "content-type")
        ) {
          headers.push({
            key: "Content-Type",
            value: chosenType,
            enabled: true,
          });
        }
      }

      // Security: explicit empty array on the operation means "no auth".
      const auth =
        operation.security && operation.security.length === 0
          ? {
              authType: "none" as const,
              bearerToken: null,
              basicUsername: null,
              basicPassword: null,
            }
          : defaultAuth;

      requests.push({
        name,
        method: method as ApiRequest["method"],
        url,
        headers,
        body,
        bodyType,
        ...auth,
        // OpenAPI tags map naturally to folders
        folder:
          Array.isArray(operation.tags) && operation.tags.length > 0
            ? String(operation.tags[0])
            : null,
      });
    }
  }

  if (requests.length === 0) {
    throw new Error(
      "The OpenAPI document contains no operations under paths[]",
    );
  }

  const title = doc.info?.title ?? "Imported OpenAPI";
  const version = doc.info?.version ? ` ${doc.info.version}` : "";
  return { name: `${title}${version}`, requests, warnings };
}

// ── Postman v2.x ────────────────────────────────────────────────────────────

type PmItem = {
  name?: string;
  request?: {
    method?: string;
    url?:
      | string
      | {
          raw?: string;
          protocol?: string;
          host?: string[];
          path?: string[];
          query?: { key: string; value?: string; disabled?: boolean }[];
        };
    header?: { key: string; value?: string; disabled?: boolean }[];
    body?: {
      mode?: string;
      raw?: string;
      options?: { raw?: { language?: string } };
      urlencoded?: { key: string; value?: string; disabled?: boolean }[];
      formdata?: {
        key: string;
        value?: string;
        type?: string;
        disabled?: boolean;
      }[];
    };
    auth?: {
      type?: string;
      bearer?: { key: string; value?: string }[];
      basic?: { key: string; value?: string }[];
    };
  };
  item?: PmItem[]; // folder
};

function pmUrl(req: NonNullable<PmItem["request"]>): string {
  if (!req.url) return "";
  if (typeof req.url === "string") return req.url;
  if (req.url.raw) return req.url.raw;
  const proto = req.url.protocol ?? "https";
  const host = (req.url.host ?? []).join(".");
  const path = (req.url.path ?? []).join("/");
  const query = (req.url.query ?? [])
    .filter((q) => !q.disabled)
    .map((q) => `${q.key}=${q.value ?? ""}`)
    .join("&");
  let url = `${proto}://${host}${path ? "/" + path : ""}`;
  if (query) url += `?${query}`;
  return url;
}

function pmBody(req: NonNullable<PmItem["request"]>): {
  body: string | null;
  bodyType: ApiRequest["bodyType"];
} {
  const b = req.body;
  if (!b || !b.mode || b.mode === "none" || b.mode === undefined)
    return { body: null, bodyType: "none" };
  if (b.mode === "raw") {
    const lang = b.options?.raw?.language;
    return { body: b.raw ?? null, bodyType: lang === "json" ? "json" : "text" };
  }
  if (b.mode === "urlencoded" || b.mode === "formdata") {
    const pairs: {
      key: string;
      value?: string;
      type?: string;
      disabled?: boolean;
    }[] = (b.mode === "urlencoded" ? b.urlencoded : b.formdata) ?? [];
    const encoded = pairs
      .filter((p) => !p.disabled && p.type !== "file")
      .map(
        (p) =>
          `${encodeURIComponent(p.key)}=${encodeURIComponent(p.value ?? "")}`,
      )
      .join("&");
    return { body: encoded || null, bodyType: "form" };
  }
  return { body: null, bodyType: "none" };
}

function pmAuth(
  req: NonNullable<PmItem["request"]>,
): Pick<
  ParsedRequest,
  "authType" | "bearerToken" | "basicUsername" | "basicPassword"
> {
  if (req.auth?.type === "bearer") {
    const token =
      req.auth.bearer?.find((e) => e.key === "token")?.value ??
      req.auth.bearer?.[0]?.value ??
      null;
    return {
      authType: "bearer",
      bearerToken: token,
      basicUsername: null,
      basicPassword: null,
    };
  }
  if (req.auth?.type === "basic") {
    const entries = req.auth.basic ?? [];
    const value = (key: string) =>
      entries.find((e) => e.key === key)?.value ?? null;
    return {
      authType: "basic",
      bearerToken: null,
      basicUsername: value("username"),
      basicPassword: value("password"),
    };
  }
  return {
    authType: "inherit",
    bearerToken: null,
    basicUsername: null,
    basicPassword: null,
  };
}

function walkPmItems(
  items: PmItem[],
  prefix: string,
  out: ParsedRequest[],
  warnings: string[],
) {
  for (const item of items) {
    if (item.item) {
      // Postman folders become real folders (nested levels are joined).
      walkPmItems(
        item.item,
        prefix ? `${prefix} / ${item.name}` : (item.name ?? ""),
        out,
        warnings,
      );
      continue;
    }
    if (!item.request) continue;
    const name = item.name ?? "Unnamed";
    out.push({
      name,
      method: normalizeMethod(item.request.method, warnings, name),
      url: pmUrl(item.request),
      headers: (item.request.header ?? []).map((h) => ({
        key: h.key,
        value: h.value ?? "",
        enabled: !h.disabled,
      })),
      ...pmBody(item.request),
      ...pmAuth(item.request),
      folder: prefix || null,
    });
  }
}

// ── Native format ───────────────────────────────────────────────────────────

// A topic can only sit directly under the collection; every deeper level is a folder.
function parseFolderPath(raw: unknown): FolderStep[] {
  if (!Array.isArray(raw)) return [];
  const steps: FolderStep[] = [];
  for (const step of raw as Record<string, unknown>[]) {
    const name = String(step?.name ?? "").trim();
    if (!name) continue;
    steps.push({ name, type: steps.length === 0 && step.type === "topic" ? "topic" : "folder" });
  }
  return steps;
}

function parseNative(
  obj: Record<string, unknown>,
  warnings: string[],
): ParsedCollection {
  const list = Array.isArray(obj.requests) ? obj.requests : [];
  const requests = list.map((r: Record<string, unknown>) => {
    const name = String(r.name ?? "Unnamed");
    const folderPath = parseFolderPath(r.folderPath);
    const authTypeRaw = String(r.authType ?? "inherit");
    return {
      name,
      method: normalizeMethod(r.method, warnings, name),
      url: String(r.url ?? ""),
      headers: Array.isArray(r.headers)
        ? (r.headers as Record<string, unknown>[]).map((h) => ({
            key: String(h.key ?? ""),
            value: String(h.value ?? ""),
            enabled: h.enabled !== false,
          }))
        : [],
      body: r.body != null ? String(r.body) : null,
      bodyType: (
        ["none", "json", "text", "form", "multipart"] as const
      ).includes(r.bodyType as never)
        ? (r.bodyType as ApiRequest["bodyType"])
        : "none",
      authType: (
        ["inherit", "none", "basic", "bearer", "entra", "session"] as const
      ).includes(authTypeRaw as never)
        ? (authTypeRaw as ApiRequest["authType"])
        : "inherit",
      bearerToken: r.bearerToken != null ? String(r.bearerToken) : null,
      basicUsername: r.basicUsername != null ? String(r.basicUsername) : null,
      basicPassword: r.basicPassword != null ? String(r.basicPassword) : null,
      folder: folderPath.length
        ? folderPath.map((step) => step.name).join(" / ")
        : r.folder != null && String(r.folder).trim() !== ""
          ? String(r.folder).trim()
          : null,
      folderPath,
    };
  });
  return {
    name: String(obj.name ?? "Imported collection"),
    requests,
    warnings,
  };
}

// ── Entry point ─────────────────────────────────────────────────────────────

/** A project export ({ name, collections: [native…] }); null for any other document. */
export function parseProjectBundle(raw: string): ParsedCollection[] | null {
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return null;
  }
  const record = obj as Record<string, unknown> | null;
  if (!record || typeof record !== "object" || !Array.isArray(record.collections) || Array.isArray(record.requests)) return null;
  const parsed = record.collections
    .filter((collection) => Array.isArray(collection?.requests) && collection.requests.length > 0)
    .map((collection) => parseCollectionJson(JSON.stringify(collection)));
  if (parsed.length === 0) throw new Error("The project export contains no requests");
  return parsed;
}

export function parseCollectionJson(raw: string): ParsedCollection {
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    // Not JSON — try YAML (many OpenAPI specs are .yaml)
    try {
      obj = parseYaml(raw);
    } catch {
      throw new Error("Could not parse the input as JSON or YAML");
    }
  }
  if (typeof obj !== "object" || obj === null) {
    throw new Error("The document must be an object");
  }
  const record = obj as Record<string, unknown>;
  const warnings: string[] = [];

  // OpenAPI 3.x
  if (typeof record.openapi === "string") {
    const version = record.openapi;
    if (!version.startsWith("3.")) {
      throw new Error(
        `OpenAPI ${version} is not supported — only OpenAPI 3.x (e.g. 3.0.1)`,
      );
    }
    return parseOpenApi(record as OaDocument, warnings);
  }

  // Swagger 2.0 — give a clear, actionable error
  if (typeof record.swagger === "string") {
    throw new Error(
      `Swagger ${record.swagger} detected — convert it to OpenAPI 3.x first (e.g. via editor.swagger.io: Edit → Convert to OpenAPI 3)`,
    );
  }

  // Postman v2.x: has info.schema (getpostman.com) + item[]
  const info = record.info as Record<string, unknown> | undefined;
  if (Array.isArray(record.item)) {
    const requests: ParsedRequest[] = [];
    walkPmItems(record.item as PmItem[], "", requests, warnings);
    if (requests.length === 0)
      throw new Error("The Postman collection contains no requests");
    return {
      name: String(info?.name ?? record.name ?? "Imported collection"),
      requests,
      warnings,
    };
  }

  if (Array.isArray(record.requests)) {
    const parsed = parseNative(record, warnings);
    if (parsed.requests.length === 0)
      throw new Error("The JSON contains no requests");
    return parsed;
  }

  throw new Error(
    "Unrecognized format — expected an OpenAPI 3.x document, a Postman v2.x collection, or the native format ({name, requests[]})",
  );
}
