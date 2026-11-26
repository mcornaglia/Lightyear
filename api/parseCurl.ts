// Converts a curl command into a request definition.
// Handles: line continuations, single/double quotes, -X/--request,
// -H/--header, -d/--data*, --url, -u/--user, -A/--user-agent, joined short
// flags (-XPOST), --flag=value form, and common boolean flags.

import type { ApiRequest } from "@db/schema";

export type HeaderEntry = { key: string; value: string; enabled: boolean };

export type ParsedCurl = {
  name: string;
  method: ApiRequest["method"];
  url: string;
  headers: HeaderEntry[];
  body: string | null;
  bodyType: ApiRequest["bodyType"];
  authType: ApiRequest["authType"];
  bearerToken: string | null;
  warnings: string[];
};

/** Shell-ish tokenizer: quotes, escapes, backslash-newline continuations. */
function tokenize(cmd: string): string[] {
  const s = cmd.replace(/\\\r?\n/g, " ");
  const tokens: string[] = [];
  let cur = "";
  let quote: "'" | '"' | null = null;
  let started = false;

  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote === "'") {
      if (c === "'") quote = null;
      else cur += c;
    } else if (quote === '"') {
      if (c === '"') quote = null;
      else if (c === "\\" && i + 1 < s.length && ['"', "\\", "$", "`"].includes(s[i + 1]))
        cur += s[++i];
      else cur += c;
    } else {
      if (c === "'") {
        quote = "'";
        started = true;
      } else if (c === '"') {
        quote = '"';
        started = true;
      } else if (/\s/.test(c)) {
        if (started || cur) {
          tokens.push(cur);
          cur = "";
          started = false;
        }
      } else if (c === "\\" && i + 1 < s.length) {
        cur += s[++i];
        started = true;
      } else {
        cur += c;
        started = true;
      }
    }
  }
  if (started || cur) tokens.push(cur);
  return tokens;
}

// Flags that consume the next token; map to a canonical key.
const VALUE_FLAGS: Record<string, string> = {
  "-X": "method",
  "--request": "method",
  "-H": "header",
  "--header": "header",
  "-d": "data",
  "--data": "data",
  "--data-raw": "data",
  "--data-binary": "data",
  "--data-ascii": "data",
  "--url": "url",
  "-u": "user",
  "--user": "user",
  "-A": "useragent",
  "--user-agent": "useragent",
};

// Boolean flags we silently ignore.
const IGNORED_FLAGS = new Set([
  "-i", "-s", "-S", "-k", "-L", "-v", "-g", "-N",
  "--include", "--silent", "--show-error", "--insecure", "--location",
  "--verbose", "--compressed", "--no-buffer", "--globoff", "--http1.1",
  "--http2", "--ipv4", "--ipv6",
]);

export function parseCurl(command: string): ParsedCurl {
  const warnings: string[] = [];
  let tokens = tokenize(command.trim());
  if (tokens[0] === "curl") tokens = tokens.slice(1);
  if (tokens.length === 0) throw new Error("Empty curl command");

  let method: string | null = null;
  let url = "";
  const headers: HeaderEntry[] = [];
  const dataParts: string[] = [];
  let userAuth: string | null = null;

  const unknownFlags: string[] = [];

  for (let i = 0; i < tokens.length; i++) {
    let tok = tokens[i];

    // Split --flag=value
    let inlineValue: string | null = null;
    if (tok.startsWith("--") && tok.includes("=")) {
      const eq = tok.indexOf("=");
      inlineValue = tok.slice(eq + 1);
      tok = tok.slice(0, eq);
    }

    // Joined short flags: -XPOST, -HHeader: x, -dfoo
    let canonical = VALUE_FLAGS[tok];
    if (!canonical && /^-[XHdAu].+/.test(tok)) {
      canonical = VALUE_FLAGS[tok.slice(0, 2)];
      if (canonical) inlineValue = tok.slice(2);
    }

    if (canonical) {
      const value = inlineValue ?? tokens[++i];
      if (value === undefined)
        throw new Error(`Flag ${tok} is missing a value`);
      switch (canonical) {
        case "method":
          method = value.toUpperCase();
          break;
        case "header": {
          const colon = value.indexOf(":");
          if (colon > 0) {
            headers.push({
              key: value.slice(0, colon).trim(),
              value: value.slice(colon + 1).trim(),
              enabled: true,
            });
          } else {
            warnings.push(`Ignored malformed header "${value}"`);
          }
          break;
        }
        case "data":
          dataParts.push(value);
          break;
        case "url":
          url = value;
          break;
        case "user":
          userAuth = value;
          break;
        case "useragent":
          headers.push({ key: "User-Agent", value, enabled: true });
          break;
      }
      continue;
    }

    if (IGNORED_FLAGS.has(tok)) continue;

    if (tok.startsWith("-")) {
      unknownFlags.push(tok);
      continue;
    }

    // First bare token wins as URL
    if (!url) url = tok;
  }

  if (unknownFlags.length) {
    warnings.push(`Ignored unsupported flags: ${unknownFlags.join(", ")}`);
  }

  if (!url) throw new Error("No URL found in the curl command");
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    url = `https://${url}`;
    warnings.push("URL had no scheme — assumed https://");
  }

  // Basic auth via -u
  if (userAuth) {
    headers.push({
      key: "Authorization",
      value: `Basic ${Buffer.from(userAuth).toString("base64")}`,
      enabled: true,
    });
  }

  // Extract bearer auth into the request's auth settings
  // A cURL command without an explicit authorization mechanism should behave
  // like a newly created API: inherit the collection/folder/project setting.
  let authType: ParsedCurl["authType"] = "inherit";
  let bearerToken: string | null = null;
  for (let i = headers.length - 1; i >= 0; i--) {
    const h = headers[i];
    if (h.key.toLowerCase() === "authorization") {
      const m = /^Bearer\s+(.+)$/i.exec(h.value);
      if (m) {
        authType = "bearer";
        bearerToken = m[1];
        headers.splice(i, 1);
      }
    }
  }

  // Body
  let body: string | null = null;
  let bodyType: ParsedCurl["bodyType"] = "none";
  if (dataParts.length > 0) {
    body = dataParts.join("&");
    try {
      JSON.parse(body);
      bodyType = "json";
    } catch {
      bodyType = /^[^\s=]+=[^\s]*(&[^\s=]+=[^\s]*)*$/.test(body)
        ? "form"
        : "text";
    }
  }

  const finalMethod = (method ?? (dataParts.length ? "POST" : "GET")) as ApiRequest["method"];
  const validMethods = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
  if (!validMethods.includes(finalMethod)) {
    warnings.push(`Unknown method "${finalMethod}", defaulted to GET`);
  }

  let name: string;
  try {
    const u = new URL(url);
    const pathSegments = u.pathname.split("/").filter(Boolean);
    name = decodeURIComponent(pathSegments.at(-1) ?? "") || u.hostname;
  } catch {
    name = "Imported curl request";
  }

  return {
    name,
    method: validMethods.includes(finalMethod) ? finalMethod : "GET",
    url,
    headers,
    body,
    bodyType,
    authType,
    bearerToken,
    warnings,
  };
}
