export type CurlShell = "bash" | "cmd";

type RecordedCall = {
  method: string;
  url: string;
  requestHeaders: Record<string, string> | null;
  requestBody: string | null;
};

const quoteFor = (shell: CurlShell) =>
  shell === "bash"
    ? (v: string) => `'${v.replaceAll("'", `'\\''`)}'`
    : (v: string) => `"${v.replaceAll('"', '\\"').replaceAll("%", "%%")}"`;

// A multipart call is recorded as its field list, not the encoded body.
function multipartFields(body: string) {
  try {
    const parsed: unknown = JSON.parse(body);
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    return parsed.every((e) => e && typeof e === "object" && "name" in e && (e.kind === "file" || e.kind === "field"))
      ? (parsed as Array<{ name: string; kind: string; value?: string; fileName?: string }>)
      : null;
  } catch {
    return null;
  }
}

/** The cURL command for a recorded call; secret headers stay redacted, as stored. */
export function recordedCallAsCurl(call: RecordedCall, shell: CurlShell) {
  const quote = quoteFor(shell);
  const withBody = !!call.requestBody && !["GET", "HEAD"].includes(call.method);
  const fields = withBody ? multipartFields(call.requestBody!) : null;
  const parts = [`curl -X ${call.method === "WS" ? "GET" : call.method} ${quote(call.url)}`];
  for (const [key, value] of Object.entries(call.requestHeaders ?? {})) {
    if (fields && key.toLowerCase() === "content-type") continue;
    parts.push(`-H ${quote(`${key}: ${value}`)}`);
  }
  if (fields) {
    for (const f of fields) parts.push(`-F ${quote(f.kind === "file" ? `${f.name}=@${f.fileName ?? "file"}` : `${f.name}=${f.value ?? ""}`)}`);
  } else if (withBody) {
    parts.push(`--data-raw ${quote(call.requestBody!)}`);
  }
  return parts.join(shell === "bash" ? " \\\n  " : " ^\n  ");
}
